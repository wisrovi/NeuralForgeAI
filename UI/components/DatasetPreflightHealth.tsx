import React, { useState, useEffect } from 'react';
import { 
  CheckCircle2, 
  AlertTriangle, 
  AlertCircle, 
  ShieldCheck, 
  ChevronDown, 
  ChevronUp, 
  Sparkles,
  Loader2,
  Wand2
} from 'lucide-react';
import { API_BASE } from '../constants';

interface DatasetPreflightHealthProps {
  dataPath?: string;
  modelName?: string;
  batchSize?: number;
  epochs?: number;
  cache?: boolean | string;
  onValidationChange?: (isValid: boolean) => void;
  onApplySuggestion?: (suggestedPath: string) => void;
}

interface ServerValidationResult {
  valid: boolean;
  path: string;
  size_bytes?: number | null;
  error?: string | null;
  suggestions?: string[];
}

export const DatasetPreflightHealth: React.FC<DatasetPreflightHealthProps> = ({
  dataPath,
  modelName = 'yolo11n.pt',
  batchSize = 16,
  epochs = 5,
  cache,
  onValidationChange,
  onApplySuggestion
}) => {
  const [showTechnicalDetails, setShowTechnicalDetails] = useState<boolean>(false);
  const [isCheckingStorage, setIsCheckingStorage] = useState<boolean>(false);
  const [serverResult, setServerResult] = useState<ServerValidationResult | null>(null);

  const cleanPath = dataPath ? dataPath.trim() : '';
  const lowerPath = cleanPath.toLowerCase();
  const normPath = cleanPath.replace(/\\/g, '/').replace(/\/$/, '');

  // Pre-flight checks aligned with server-side api/utils/preflight.py
  const isCifsMounted =
    cleanPath.startsWith('/datasets/') ||
    cleanPath.startsWith('datasets/') ||
    cleanPath.startsWith('//');
  const hasYamlExt = lowerPath.endsWith('.yaml') || lowerPath.endsWith('.yml');
  const isSegmentModel = modelName.includes('-seg');
  const isClassifyModel = modelName.includes('-cls');

  const hasPlaceholder =
    (cleanPath.startsWith('<') && cleanPath.endsWith('>')) ||
    cleanPath.includes('path/to/') ||
    cleanPath.includes('YOUR_DATASET') ||
    ['todo', 'dummy', 'undefined', 'null'].includes(lowerPath);

  const invalidExts = ['.txt', '.csv', '.png', '.jpg', '.jpeg', '.json', '.pt', '.pth', '.onnx', '.py'];
  const hasInvalidExt = invalidExts.some((ext) => lowerPath.endsWith(ext));

  const isTooGeneric =
    normPath === '/datasets' ||
    normPath === 'datasets' ||
    normPath === '/datasets/data.yaml' ||
    normPath === '/datasets/dataset.yaml';

  // Both YAML descriptors (.yaml/.yml) AND dataset directories (e.g. YOLO classification) are valid
  const syntaxValid = Boolean(cleanPath && !hasPlaceholder && !hasInvalidExt && !isTooGeneric);

  useEffect(() => {
    if (!syntaxValid || !cleanPath) {
      setServerResult(null);
      setIsCheckingStorage(false);
      onValidationChange?.(false);
      return;
    }

    // Non-CIFS paths (e.g. container-embedded /examples/...) are valid without CIFS Samba check
    if (!isCifsMounted) {
      setServerResult(null);
      setIsCheckingStorage(false);
      onValidationChange?.(true);
      return;
    }

    let isMounted = true;
    setIsCheckingStorage(true);

    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`${API_BASE}/api/v1/datasets/validate?path=${encodeURIComponent(cleanPath)}`);
        if (!isMounted) return;

        if (res.ok) {
          const data: ServerValidationResult = await res.json();
          setServerResult(data);
          onValidationChange?.(Boolean(data.valid));
        } else {
          setServerResult({
            valid: false,
            path: cleanPath,
            error: `Error HTTP ${res.status} al verificar almacenamiento.`,
            suggestions: []
          });
          onValidationChange?.(false);
        }
      } catch (err: any) {
        if (!isMounted) return;
        setServerResult({
          valid: false,
          path: cleanPath,
          error: `No se pudo conectar con el servicio de validación de almacenamiento (${err.message || 'error de red'}).`,
          suggestions: []
        });
        onValidationChange?.(false);
      } finally {
        if (isMounted) {
          setIsCheckingStorage(false);
        }
      }
    }, 250);

    return () => {
      isMounted = false;
      clearTimeout(timer);
    };
  }, [cleanPath, syntaxValid, isCifsMounted]);

  if (!cleanPath) {
    return null;
  }

  let healthScore = 100;
  let statusTier = 'Verificado';
  let statusColor = 'text-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800';
  let summaryMessage = 'Ruta del dataset conforme a las normas de validación pre-vuelo de NeuralForge.';
  const issues: { type: 'warning' | 'info' | 'error'; message: string; suggestion: string; suggestionPath?: string }[] = [];

  if (hasPlaceholder) {
    healthScore = 0;
    statusTier = 'Placeholder Detectado';
    statusColor = 'text-red-600 bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800';
    summaryMessage = 'La ruta contiene marcadores de posición sin configurar que serán rechazados por el servidor.';
    issues.push({
      type: 'error',
      message: 'Ruta no configurada (contiene texto de plantilla).',
      suggestion: 'Reemplaza el marcador de posición por la ruta absoluta real de tu dataset en el cluster.'
    });
  } else if (hasInvalidExt) {
    healthScore = 0;
    statusTier = 'Extensión Inválida';
    statusColor = 'text-red-600 bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800';
    summaryMessage = 'La ruta especificada no apunta a un descriptor YAML ni a un directorio de dataset válido.';
    issues.push({
      type: 'error',
      message: 'Extensión de archivo no admitida para la clave data.',
      suggestion: 'La clave train.data debe apuntar a un descriptor .yaml / .yml o a la carpeta raíz del dataset.'
    });
  } else if (isTooGeneric) {
    healthScore = 0;
    statusTier = 'Ruta Demasiado Genérica';
    statusColor = 'text-amber-600 bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800';
    summaryMessage = 'La ruta apunta directamente a /datasets sin especificar el subdirectorio del proyecto.';
    issues.push({
      type: 'error',
      message: 'Falta subcarpeta de proyecto en /datasets.',
      suggestion: 'Especifica la ruta completa incluyendo el proyecto (ejemplo: /datasets/MI_PROYECTO/data.yaml o /datasets/clasificacion/mi_dataset/).'
    });
  } else if (!isCifsMounted) {
    healthScore = 90;
    statusTier = 'Ruta Local de Worker';
    statusColor = 'text-blue-600 bg-blue-50 dark:bg-blue-950/40 border-blue-200 dark:border-blue-800';
    summaryMessage = 'La ruta apunta a un directorio o descriptor local del contenedor worker (ej. /examples/...).';
    issues.push({
      type: 'info',
      message: 'Dataset local del entorno de ejecución.',
      suggestion: 'Se resolverá directamente dentro del contenedor del worker GPU.'
    });
  } else if (isCheckingStorage) {
    healthScore = 50;
    statusTier = 'Comprobando en Almacenamiento...';
    statusColor = 'text-blue-600 bg-blue-50 dark:bg-blue-950/40 border-blue-200 dark:border-blue-800';
    summaryMessage = 'Verificando la existencia física del dataset en el volumen Samba CIFS del clúster...';
  } else if (serverResult && !serverResult.valid) {
    healthScore = 0;
    statusTier = 'Dataset No Encontrado';
    statusColor = 'text-red-600 bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800';
    summaryMessage = 'La ruta indicada NO existe en el almacenamiento compartido CIFS del clúster.';
    const bestSugg = serverResult.suggestions && serverResult.suggestions.length > 0 ? serverResult.suggestions[0] : undefined;
    issues.push({
      type: 'error',
      message: 'Ruta inexistente en el almacenamiento compartido.',
      suggestion: bestSugg 
        ? `Se ha localizado un dataset coincidente en: ${bestSugg}` 
        : 'Verifica la ruta exacta y asegúrate de que el dataset fue subido al servidor CIFS.',
      suggestionPath: bestSugg
    });
  } else if (serverResult && serverResult.valid) {
    healthScore = 100;
    statusTier = hasYamlExt ? 'Verificado en CIFS' : 'Directorio Verificado en CIFS';
    statusColor = 'text-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800';
    summaryMessage = hasYamlExt
      ? `Descriptor YAML verificado exitosamente en el almacenamiento compartido (${serverResult.size_bytes || 0} bytes).`
      : 'Directorio de dataset verificado exitosamente en el almacenamiento compartido CIFS.';
    issues.push({
      type: 'info',
      message: hasYamlExt ? 'Ruta física y descriptor confirmados.' : 'Directorio de dataset confirmado.',
      suggestion: hasYamlExt
        ? `Descriptor: ${cleanPath.split('/').pop()} localizado y accesible para los workers GPU.`
        : 'Carpeta de dataset accesible para clasificación YOLO o auto-descubrimiento de estructura.'
    });

    if (isCifsMounted && (cache === false || cache === 'false')) {
      issues.push({
        type: 'warning',
        message: 'Dataset montado por red Samba CIFS con cache: false.',
        suggestion: 'Las imágenes se descargarán por la red en cada época (~10 minutos por época). Activa `cache: ram` o `cache: disk` en el bloque train para acelerar el entrenamiento hasta 8x.'
      });
    }
  }

  return (
    <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 p-5 shadow-sm space-y-4 animate-fade-in">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-gray-100 dark:border-gray-800">
        <div className="flex items-center gap-2.5">
          <div className={`p-2 rounded-lg ${isCheckingStorage ? 'bg-blue-50 text-blue-600 animate-spin' : healthScore >= 90 ? 'bg-emerald-50 text-emerald-600' : 'bg-red-50 text-red-600'} dark:bg-gray-800`}>
            {isCheckingStorage ? <Loader2 size={20} /> : <ShieldCheck size={20} />}
          </div>
          <div>
            <h4 className="font-bold text-gray-900 dark:text-white text-sm flex items-center gap-2">
              Auditoría Pre-Vuelo del Dataset
              <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border ${statusColor}`}>
                {statusTier} ({healthScore}%)
              </span>
            </h4>
            <p className="text-xs text-gray-500 dark:text-gray-400">
              Validación en tiempo real contra el sistema de archivos compartido del clúster.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setShowTechnicalDetails(!showTechnicalDetails)}
          className="text-xs text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1 self-start sm:self-center"
        >
          {showTechnicalDetails ? 'Ocultar Parámetros' : 'Ver Detalles del Dataset'}
          {showTechnicalDetails ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        </button>
      </div>

      <div className="p-3.5 bg-gray-50 dark:bg-gray-800/60 rounded-lg text-xs flex items-start gap-2.5">
        <Sparkles size={16} className={`shrink-0 mt-0.5 ${healthScore >= 90 ? 'text-emerald-500' : healthScore === 0 ? 'text-red-500' : 'text-indigo-500'}`} />
        <span className="text-gray-700 dark:text-gray-300 font-medium leading-relaxed">
          {summaryMessage}
        </span>
      </div>

      {issues.length > 0 && (
        <div className="space-y-2">
          {issues.map((issue, idx) => (
            <div 
              key={idx} 
              className={`p-3 rounded-lg border text-xs flex flex-col gap-2 ${
                issue.type === 'error' 
                  ? 'bg-red-50/50 dark:bg-red-950/20 border-red-200 dark:border-red-900/40 text-red-800 dark:text-red-300'
                  : issue.type === 'warning'
                  ? 'bg-amber-50/50 dark:bg-amber-950/20 border-amber-200 dark:border-amber-900/40 text-amber-800 dark:text-amber-300'
                  : 'bg-emerald-50/40 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-900/40 text-emerald-800 dark:text-emerald-300'
              }`}
            >
              <div className="flex items-start gap-2.5">
                {issue.type === 'error' ? (
                  <AlertCircle size={16} className="text-red-500 shrink-0 mt-0.5" />
                ) : issue.type === 'warning' ? (
                  <AlertTriangle size={16} className="text-amber-500 shrink-0 mt-0.5" />
                ) : (
                  <CheckCircle2 size={16} className="text-emerald-500 shrink-0 mt-0.5" />
                )}
                <div className="space-y-0.5 flex-1">
                  <span className="font-semibold block">{issue.message}</span>
                  <span className="text-[11px] opacity-90 block">{issue.suggestion}</span>
                </div>
              </div>

              {issue.suggestionPath && onApplySuggestion && (
                <div className="pt-2 border-t border-red-100 dark:border-red-900/30 flex items-center justify-between">
                  <span className="text-[11px] text-gray-500 dark:text-gray-400">¿Deseas corregir la ruta automáticamente?</span>
                  <button
                    type="button"
                    onClick={() => onApplySuggestion(issue.suggestionPath!)}
                    className="inline-flex items-center gap-1.5 px-3 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold shadow-sm transition-all"
                  >
                    <Wand2 size={13} />
                    <span>Aplicar sugerencia</span>
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {showTechnicalDetails && (
        <div className="pt-2 border-t border-gray-100 dark:border-gray-800 text-xs space-y-3 font-mono">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
            <div className="p-2.5 bg-gray-50 dark:bg-gray-800/40 rounded border border-gray-200 dark:border-gray-700">
              <span className="text-gray-500 block mb-0.5">Ruta Física / CIFS:</span>
              <span className="text-gray-800 dark:text-gray-200 break-all font-semibold">{cleanPath}</span>
            </div>
            <div className="p-2.5 bg-gray-50 dark:bg-gray-800/40 rounded border border-gray-200 dark:border-gray-700">
              <span className="text-gray-500 block mb-0.5">Arquitectura Destino:</span>
              <span className="text-gray-800 dark:text-gray-200">
                {modelName} {isSegmentModel ? '(Segmentación 2D)' : isClassifyModel ? '(Clasificación)' : '(Detección Bounding Box)'}
              </span>
            </div>
            <div className="p-2.5 bg-gray-50 dark:bg-gray-800/40 rounded border border-gray-200 dark:border-gray-700">
              <span className="text-gray-500 block mb-0.5">Carga por Lote (Batch):</span>
              <span className="text-gray-800 dark:text-gray-200">{batchSize} imágenes/iteración</span>
            </div>
            <div className="p-2.5 bg-gray-50 dark:bg-gray-800/40 rounded border border-gray-200 dark:border-gray-700">
              <span className="text-gray-500 block mb-0.5">Épocas Programadas:</span>
              <span className="text-gray-800 dark:text-gray-200">{epochs} ciclos completos</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default DatasetPreflightHealth;
