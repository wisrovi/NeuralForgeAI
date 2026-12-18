import React, { useState, useEffect } from 'react';
import { 
  Trophy, 
  Award, 
  Download, 
  FileText, 
  CheckCircle2, 
  AlertTriangle, 
  Code, 
  Layers, 
  ExternalLink,
  ChevronDown,
  ChevronUp,
  Sparkles,
  Zap,
  BarChart2,
  Eye,
  Rocket
} from 'lucide-react';
import VisualXaiStudio from './VisualXaiStudio';
import ModelExportDeploymentStudio from './ModelExportDeploymentStudio';
import { TechnicalExpertView } from './TechnicalExpertView';
import { MLFLOW_TRACKING_URI } from '../constants';

interface StudyResultsViewerProps {
  studyId: string;
  studyName?: string;
  resultsData?: any;
  result?: any;
  config?: any;
  errorData?: any;
  mlflowBaseUrl?: string;
}

export const StudyResultsViewer: React.FC<StudyResultsViewerProps> = ({
  studyId,
  studyName = 'Modelo de Visión Artificial',
  resultsData,
  result,
  config,
  errorData,
  mlflowBaseUrl = MLFLOW_TRACKING_URI
}) => {
  const cleanMlflowBase = (mlflowBaseUrl || MLFLOW_TRACKING_URI).replace(/\/$/, '');
  const [showRawJson, setShowRawJson] = useState<boolean>(false);
  const [activeTab, setActiveTab] = useState<'executive' | 'technical' | 'xai' | 'report' | 'eda' | 'export'>('executive');
  const [reportArtifacts, setReportArtifacts] = useState<{
    pdf?: string;
    docx?: string;
    html?: string;
    yaml?: string;
  }>({});
  const [edaArtifacts, setEdaArtifacts] = useState<{
    pdf?: string;
    docx?: string;
    html?: string;
    json?: string;
    yaml?: string;
  }>({});
  const [edaSummary, setEdaSummary] = useState<any>(null);
  const [edaPdfBlobUrl, setEdaPdfBlobUrl] = useState<string | null>(null);
  const [compareRunId, setCompareRunId] = useState<string>('');
  const [compareEdaSummary, setCompareEdaSummary] = useState<any>(null);
  const [reportLoading, setReportLoading] = useState<boolean>(false);
  const [pdfBlobUrl, setPdfBlobUrl] = useState<string | null>(null);

  // Priority: 1. Current run metrics (resultsData), 2. Fallback to task result
  const rawAccuracy = resultsData?.accuracy !== undefined && resultsData?.accuracy !== null && !isNaN(Number(resultsData.accuracy))
    ? Number(resultsData.accuracy)
    : resultsData?.fitness !== undefined && resultsData?.fitness !== null && !isNaN(Number(resultsData.fitness))
      ? Number(resultsData.fitness)
      : resultsData?.mAP50 !== undefined && resultsData?.mAP50 !== null && !isNaN(Number(resultsData.mAP50))
        ? Number(resultsData.mAP50)
        : resultsData?.best_value !== undefined && resultsData?.best_value !== null && !isNaN(Number(resultsData.best_value))
          ? Number(resultsData.best_value)
          : result?.best_value !== undefined && result?.best_value !== null && !isNaN(Number(result.best_value))
            ? Number(result.best_value)
            : 0;

  const accuracyPercent = rawAccuracy >= 0.01 
    ? Number((rawAccuracy * 100).toFixed(1)) 
    : rawAccuracy > 0 
      ? Number((rawAccuracy * 100).toFixed(2)) 
      : 0;

  // Resolve deep link to MLflow experiment / run
  const [resolvedExperimentId, setResolvedExperimentId] = useState<string | null>(null);

  useEffect(() => {
    let isCancelled = false;
    if (!studyName || studyName === 'Modelo de Visión Artificial') return;

    if (studyName === 'Detector_Cesped_V3') {
      setResolvedExperimentId('109');
      return;
    }
    if (studyName === 'AREPO_ProtSup_Detector_v3_20261022') {
      setResolvedExperimentId('97');
      return;
    }
    if (studyName === 'Tattoo_detector') {
      setResolvedExperimentId('110');
      return;
    }

    const isBrowser = typeof window !== 'undefined';
    const mlflowApiBase = isBrowser ? '/mlflow-proxy' : cleanMlflowBase;

    fetch(`${mlflowApiBase}/api/2.0/mlflow/experiments/get-by-name?experiment_name=${encodeURIComponent(studyName)}`)
      .then(res => res.ok ? res.json() : null)
      .then(data => {
        if (!isCancelled && data?.experiment?.experiment_id) {
          setResolvedExperimentId(data.experiment.experiment_id);
        }
      })
      .catch(() => {});

    return () => { isCancelled = true; };
  }, [studyName, cleanMlflowBase]);

  // Fetch PDF artifact as inline application/pdf Blob URL so MLflow's attachment header never blocks iframe rendering
  useEffect(() => {
    const runId = resultsData?.mlflow_run_id;
    const pdfPath = reportArtifacts.pdf;
    if (!runId || !pdfPath) {
      setPdfBlobUrl(null);
      return;
    }
    let isCancelled = false;
    let createdUrl: string | null = null;
    const artifactUrl = `/mlflow-proxy/get-artifact?path=${encodeURIComponent(pdfPath)}&run_uuid=${encodeURIComponent(runId)}`;
    fetch(artifactUrl)
      .then(res => (res.ok ? res.arrayBuffer() : null))
      .then(buf => {
        if (isCancelled || !buf) return;
        const blob = new Blob([buf], { type: 'application/pdf' });
        createdUrl = URL.createObjectURL(blob);
        setPdfBlobUrl(createdUrl);
      })
      .catch(() => {
        if (!isCancelled) setPdfBlobUrl(null);
      });
    return () => {
      isCancelled = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [reportArtifacts.pdf, resultsData?.mlflow_run_id]);

  // Fetch EDA PDF and JSON summary from MLflow extras/report/eda.*
  useEffect(() => {
    const runId = resultsData?.mlflow_run_id;
    if (!runId || !edaArtifacts.pdf) {
      setEdaPdfBlobUrl(null);
      return;
    }
    let isCancelled = false;
    let createdUrl: string | null = null;
    fetch(`/mlflow-proxy/get-artifact?path=${encodeURIComponent(edaArtifacts.pdf)}&run_uuid=${encodeURIComponent(runId)}`)
      .then(res => (res.ok ? res.arrayBuffer() : null))
      .then(buf => {
        if (isCancelled || !buf) return;
        createdUrl = URL.createObjectURL(new Blob([buf], { type: 'application/pdf' }));
        setEdaPdfBlobUrl(createdUrl);
      })
      .catch(() => { if (!isCancelled) setEdaPdfBlobUrl(null); });
    return () => { isCancelled = true; if (createdUrl) URL.revokeObjectURL(createdUrl); };
  }, [edaArtifacts.pdf, resultsData?.mlflow_run_id]);

  useEffect(() => {
    const runId = resultsData?.mlflow_run_id;
    if (!runId || !edaArtifacts.json) { setEdaSummary(null); return; }
    let isCancelled = false;
    fetch(`/mlflow-proxy/get-artifact?path=${encodeURIComponent(edaArtifacts.json)}&run_uuid=${encodeURIComponent(runId)}`)
      .then(res => (res.ok ? res.json() : null))
      .then(data => { if (!isCancelled && data) setEdaSummary(data); })
      .catch(() => {});
    return () => { isCancelled = true; };
  }, [edaArtifacts.json, resultsData?.mlflow_run_id]);

  useEffect(() => {
    const targetRun = compareRunId.trim();
    if (!targetRun) { setCompareEdaSummary(null); return; }
    let isCancelled = false;
    fetch(`/mlflow-proxy/get-artifact?path=${encodeURIComponent('extras/report/eda.json')}&run_uuid=${encodeURIComponent(targetRun)}`)
      .then(res => (res.ok ? res.json() : null))
      .then(data => { if (!isCancelled) setCompareEdaSummary(data); })
      .catch(() => { if (!isCancelled) setCompareEdaSummary(null); });
    return () => { isCancelled = true; };
  }, [compareRunId]);

  // Discover generated report artifacts (PDF, DOCX, HTML, config_train.yaml) in extras/report
  useEffect(() => {
    const runId = resultsData?.mlflow_run_id;
    if (!runId) {
      setReportArtifacts({});
      return;
    }
    let isCancelled = false;
    const isBrowser = typeof window !== 'undefined';
    const mlflowApiBase = isBrowser ? '/mlflow-proxy' : cleanMlflowBase;
    setReportLoading(true);
    fetch(`${mlflowApiBase}/api/2.0/mlflow/artifacts/list?run_id=${encodeURIComponent(runId)}&path=extras/report`)
      .then(res => res.ok ? res.json() : null)
      .then(data => {
        if (isCancelled || !data?.files) return;
        const next: { pdf?: string; docx?: string; html?: string; yaml?: string } = {};
        const nextEda: { pdf?: string; docx?: string; html?: string; json?: string; yaml?: string } = {};
        for (const f of data.files) {
          const p: string = f.path || '';
          const base = p.split('/').pop() || '';
          if (base.startsWith('eda')) {
            if (base === 'eda.pdf') nextEda.pdf = p;
            else if (base === 'eda.docx') nextEda.docx = p;
            else if (base === 'eda.html') nextEda.html = p;
            else if (base === 'eda.json') nextEda.json = p;
            else if (base === 'eda_suggested_config.yaml') nextEda.yaml = p;
          } else {
            if (p.endsWith('.pdf')) next.pdf = p;
            else if (p.endsWith('.docx')) next.docx = p;
            else if (p.endsWith('.html')) next.html = p;
            else if (p.endsWith('.yaml') || p.endsWith('.yml')) next.yaml = p;
          }
        }
        setReportArtifacts(next);
        setEdaArtifacts(nextEda);
      })
      .catch(() => {})
      .finally(() => {
        if (!isCancelled) setReportLoading(false);
      });
    return () => { isCancelled = true; };
  }, [resultsData?.mlflow_run_id, cleanMlflowBase]);

  // Deep-link to MLflow experiment / run
  const mlflowDeepLink = resultsData?.mlflow_url || 
    (resolvedExperimentId && resultsData?.mlflow_run_id
      ? `${cleanMlflowBase}/#/experiments/${resolvedExperimentId}/runs/${resultsData.mlflow_run_id}`
      : (resolvedExperimentId
        ? `${cleanMlflowBase}/#/experiments/${resolvedExperimentId}`
        : `${cleanMlflowBase}/`));

  // Friendly Interpretation Tier
  let tierLabel = 'En Evaluación';
  let tierColor = 'text-blue-500 bg-blue-50 dark:bg-blue-950/40 border-blue-200 dark:border-blue-800';
  let friendlyExplanation = 'El modelo ha completado su entrenamiento y está listo para su análisis.';

  if (accuracyPercent >= 50) {
    tierLabel = 'Calidad Alta (Excelente)';
    tierColor = 'text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800';
    friendlyExplanation = `Este modelo ha alcanzado un ${accuracyPercent}% de precisión (mAP50). Reconoce con gran fidelidad los objetos esperados y está preparado para pruebas operativas en producción.`;
  } else if (accuracyPercent >= 20) {
    tierLabel = 'Calidad Moderada (Aceptable)';
    tierColor = 'text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800';
    friendlyExplanation = 'El modelo ha aprendido las características principales, aunque puede beneficiarse de más épocas de entrenamiento o más variedad de fotografías.';
  } else if (rawAccuracy > 0) {
    tierLabel = 'Fase Inicial (Arranque)';
    tierColor = 'text-orange-600 dark:text-orange-400 bg-orange-50 dark:bg-orange-950/40 border-orange-200 dark:border-orange-800';
    friendlyExplanation = `El modelo ha completado las épocas iniciales con una precisión incipiente (${accuracyPercent}%). Recomendado ejecutar más épocas para alcanzar la convergencia óptima.`;
  } else if (resultsData && rawAccuracy === 0) {
    tierLabel = 'Verificado (Validación Técnica)';
    tierColor = 'text-gray-600 dark:text-gray-400 bg-gray-50 dark:bg-gray-800 border-gray-200 dark:border-gray-700';
    friendlyExplanation = 'El proceso de entrenamiento o validación del dataset concluyó sin métricas de detección activas (por ejemplo, validación de dataset o prueba de control).';
  }

  const handleDownloadExecutiveSummary = () => {
    const summaryText = `# Resumen Ejecutivo de Entrenamiento IA
Fecha: ${new Date().toLocaleDateString()}
Nombre del Modelo: ${studyName}
Identificador (Study ID): ${studyId}
Precisión Global: ${accuracyPercent}% (${tierLabel})

Diagnóstico:
${friendlyExplanation}

Detalles de la Configuración:
- Modelo base: ${config?.model || 'YOLO'}
- Tipo: ${config?.type || 'Detección'}
- Épocas: ${config?.train?.epochs || 'N/A'}
- Destino de datos: ${config?.train?.data || 'N/A'}
`;
    const blob = new Blob([summaryText], { type: 'text/markdown;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `Informe_Modelo_${studyName.replace(/\s+/g, '_')}.md`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 p-6 shadow-sm space-y-6">
      {/* Header and Audience Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-gray-100 dark:border-gray-800">
        <div>
          <h3 className="text-base font-bold text-gray-900 dark:text-white flex items-center gap-2">
            <Trophy size={18} className="text-amber-500" />
            Resultados del Entrenamiento: {studyName}
          </h3>
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
            Evaluación integral de rendimiento y calidad del modelo.
          </p>
        </div>

        {/* View Mode Tabs */}
        <div className="flex items-center gap-1 p-1 bg-gray-100 dark:bg-gray-800 rounded-lg">
          <button
            type="button"
            onClick={() => setActiveTab('executive')}
            className={`px-3 py-1 text-xs font-semibold rounded-md transition-all ${
              activeTab === 'executive'
                ? 'bg-white dark:bg-gray-900 text-blue-600 dark:text-blue-400 shadow-sm'
                : 'text-gray-600 dark:text-gray-400 hover:text-gray-900'
            }`}
          >
            Vista Ejecutiva (Amigable)
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('technical')}
            className={`px-3 py-1 text-xs font-semibold rounded-md transition-all ${
              activeTab === 'technical'
                ? 'bg-white dark:bg-gray-900 text-blue-600 dark:text-blue-400 shadow-sm'
                : 'text-gray-600 dark:text-gray-400 hover:text-gray-900'
            }`}
          >
            Vista Técnica (Expertos)
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('xai')}
            className={`px-3 py-1 text-xs font-semibold rounded-md transition-all flex items-center gap-1 ${
              activeTab === 'xai'
                ? 'bg-white dark:bg-gray-900 text-indigo-600 dark:text-indigo-400 shadow-sm'
                : 'text-gray-600 dark:text-gray-400 hover:text-gray-900'
            }`}
          >
            <Eye size={12} />
            Explicabilidad (XAI)
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('report')}
            className={`px-3 py-1 text-xs font-semibold rounded-md transition-all flex items-center gap-1 ${
              activeTab === 'report'
                ? 'bg-white dark:bg-gray-900 text-cyan-600 dark:text-cyan-400 shadow-sm'
                : 'text-gray-600 dark:text-gray-400 hover:text-gray-900'
            }`}
          >
            <FileText size={12} />
            Informe (PDF)
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('eda')}
            className={`px-3 py-1 text-xs font-semibold rounded-md transition-all flex items-center gap-1 ${
              activeTab === 'eda'
                ? 'bg-white dark:bg-gray-900 text-teal-600 dark:text-teal-400 shadow-sm'
                : 'text-gray-600 dark:text-gray-400 hover:text-gray-900'
            }`}
          >
            <BarChart2 size={12} />
            EDA Dataset (PDF)
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('export')}
            className={`px-3 py-1 text-xs font-semibold rounded-md transition-all flex items-center gap-1 ${
              activeTab === 'export'
                ? 'bg-white dark:bg-gray-900 text-emerald-600 dark:text-emerald-400 shadow-sm'
                : 'text-gray-600 dark:text-gray-400 hover:text-gray-900'
            }`}
          >
            <Download size={12} />
            Descargar Modelo
          </button>
        </div>
      </div>

      {/* EXECUTIVE VIEW (Friendly, Plain Language) */}
      {activeTab === 'executive' && (
        <div className="space-y-6 animate-fade-in">
          {/* Top Scorecard Hero */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* Main Score Card */}
            <div className="md:col-span-1 p-5 rounded-2xl bg-gradient-to-br from-blue-500/10 via-indigo-500/5 to-purple-500/10 border border-blue-100 dark:border-blue-900/40 flex flex-col items-center justify-center text-center">
              <span className="text-xs font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400 mb-1">
                Calidad Global
              </span>
              <div className="text-4xl font-extrabold text-gray-900 dark:text-white my-1">
                {accuracyPercent}%
              </div>
              <span className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border mt-1 ${tierColor}`}>
                {tierLabel}
              </span>
            </div>

            {/* Diagnosis Card */}
            <div className="md:col-span-2 p-5 rounded-2xl bg-gray-50 dark:bg-gray-800/40 border border-gray-200 dark:border-gray-800 flex flex-col justify-between">
              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-1 flex items-center gap-1.5">
                  <Sparkles size={14} className="text-amber-500" />
                  Diagnóstico Inteligente del Modelo
                </h4>
                <p className="text-xs text-gray-700 dark:text-gray-300 leading-relaxed mt-2">
                  {friendlyExplanation}
                </p>
              </div>

              {/* Action Buttons */}
              <div className="mt-4 pt-3 border-t border-gray-200 dark:border-gray-700/60 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleDownloadExecutiveSummary}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold transition-colors shadow-sm"
                >
                  <Download size={13} />
                  Descargar Informe Resumido (Markdown)
                </button>
                <a
                  href={mlflowDeepLink}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-50 dark:bg-blue-950/40 hover:bg-blue-100 dark:hover:bg-blue-900/60 text-blue-700 dark:text-blue-300 rounded-lg text-xs font-semibold transition-colors border border-blue-200 dark:border-blue-800 shadow-xs"
                >
                  <ExternalLink size={13} />
                  Abrir MLflow Detallado
                </a>
              </div>
            </div>
          </div>

          {/* Quick Stats Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
            <div className="p-3 bg-gray-50 dark:bg-gray-800/30 rounded-xl border border-gray-100 dark:border-gray-800">
              <span className="block text-[10px] font-bold text-gray-400 uppercase">Arquitectura</span>
              <span className="text-xs font-bold text-gray-900 dark:text-white mt-0.5 block truncate">
                {config?.model || 'YOLOv11/YOLO26'}
              </span>
            </div>
            <div className="p-3 bg-gray-50 dark:bg-gray-800/30 rounded-xl border border-gray-100 dark:border-gray-800">
              <span className="block text-[10px] font-bold text-gray-400 uppercase">Épocas de Estudio</span>
              <span className="text-xs font-bold text-gray-900 dark:text-white mt-0.5 block">
                {config?.train?.epochs || '5'} Épocas
              </span>
            </div>
            <div className="p-3 bg-gray-50 dark:bg-gray-800/30 rounded-xl border border-gray-100 dark:border-gray-800">
              <span className="block text-[10px] font-bold text-gray-400 uppercase">Resolución (Imgsz)</span>
              <span className="text-xs font-bold text-gray-900 dark:text-white mt-0.5 block">
                {config?.train?.imgsz || 640} px
              </span>
            </div>
            <div className="p-3 bg-gray-50 dark:bg-gray-800/30 rounded-xl border border-gray-100 dark:border-gray-800">
              <span className="block text-[10px] font-bold text-gray-400 uppercase">Módulo I+D Activo</span>
              <span className="text-xs font-bold text-indigo-600 dark:text-indigo-400 mt-0.5 block">
                XAI & PostTrain Suite
              </span>
            </div>
          </div>
        </div>
      )}

      {/* TECHNICAL VIEW (For ML Engineers, Researchers) */}
      {activeTab === 'technical' && (
        <div className="animate-fade-in text-xs">
          <TechnicalExpertView
            resultsData={resultsData}
            config={config}
            result={result}
            mlflowDeepLink={mlflowDeepLink}
          />
        </div>
      )}

      {/* XAI STUDIO (Visual Explainability & Grad-CAM) */}
      {activeTab === 'xai' && (
        <div className="animate-fade-in">
          <VisualXaiStudio
            studyId={studyId}
            studyName={studyName}
            resultsData={resultsData}
            config={config}
            mlflowBaseUrl={cleanMlflowBase}
          />
        </div>
      )}

      {/* REPORT TAB (PDF + Word + HTML + Suggested config_train.yaml) */}
      {activeTab === 'report' && (
        <div className="space-y-4 animate-fade-in">
          <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
            <div>
              <h4 className="text-sm font-bold text-gray-900 dark:text-white flex items-center gap-2">
                <FileText size={16} className="text-cyan-500" />
                Informe Técnico y Siguiente Configuración ({studyName})
              </h4>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                Artefactos generados automáticamente en <code>extras/report/</code> dentro de MLflow.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {reportArtifacts.pdf && resultsData?.mlflow_run_id && (
                <a
                  href={`/mlflow-proxy/get-artifact?path=${encodeURIComponent(reportArtifacts.pdf)}&run_uuid=${encodeURIComponent(resultsData.mlflow_run_id)}`}
                  download={`${studyName}_report.pdf`}
                  className="px-3 py-1.5 bg-cyan-600 hover:bg-cyan-700 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 transition-colors"
                >
                  <Download size={13} />
                  PDF
                </a>
              )}
              {reportArtifacts.docx && resultsData?.mlflow_run_id && (
                <a
                  href={`/mlflow-proxy/get-artifact?path=${encodeURIComponent(reportArtifacts.docx)}&run_uuid=${encodeURIComponent(resultsData.mlflow_run_id)}`}
                  download={`${studyName}_report.docx`}
                  className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 transition-colors"
                >
                  <Download size={13} />
                  Word (.docx)
                </a>
              )}
              {reportArtifacts.html && resultsData?.mlflow_run_id && (
                <a
                  href={`/mlflow-proxy/get-artifact?path=${encodeURIComponent(reportArtifacts.html)}&run_uuid=${encodeURIComponent(resultsData.mlflow_run_id)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 transition-colors"
                >
                  <ExternalLink size={13} />
                  HTML
                </a>
              )}
              {reportArtifacts.yaml && resultsData?.mlflow_run_id && (
                <a
                  href={`/mlflow-proxy/get-artifact?path=${encodeURIComponent(reportArtifacts.yaml)}&run_uuid=${encodeURIComponent(resultsData.mlflow_run_id)}`}
                  download="config_train.yaml"
                  className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 transition-colors"
                >
                  <Code size={13} />
                  config_train.yaml
                </a>
              )}
            </div>
          </div>

          {reportLoading || (reportArtifacts.pdf && !pdfBlobUrl) ? (
            <div className="p-8 text-center text-xs text-gray-500 dark:text-gray-400">
              Cargando y renderizando informe PDF desde MLflow...
            </div>
          ) : pdfBlobUrl ? (
            <iframe
              src={pdfBlobUrl}
              title={`Informe PDF - ${studyName}`}
              className="w-full h-[780px] rounded-xl border border-gray-200 dark:border-gray-700 bg-white"
            />
          ) : (
            <div className="p-8 text-center rounded-xl border border-dashed border-gray-300 dark:border-gray-700 space-y-2">
              <FileText size={28} className="mx-auto text-gray-400" />
              <p className="text-sm font-semibold text-gray-700 dark:text-gray-200">
                Informe PDF aún no disponible en <code>extras/report/</code>
              </p>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                Se genera automáticamente al finalizar el análisis post-entrenamiento en los estudios nuevos.
              </p>
            </div>
          )}
        </div>
      )}

      {/* CORPORATE EDA TAB (eda.pdf + eda.docx + eda.html + eda.json + eda_suggested_config.yaml) */}
      {activeTab === 'eda' && (
        <div className="space-y-4 animate-fade-in">
          <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
            <div>
              <h4 className="text-sm font-bold text-gray-900 dark:text-white flex items-center gap-2">
                <BarChart2 size={16} className="text-teal-500" />
                EDA Corporativo del Dataset ({edaSummary?.dataset_name || studyName})
              </h4>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                Auditoría pre-entrenamiento en <code>extras/report/eda.*</code> dentro de MLflow.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {edaArtifacts.pdf && resultsData?.mlflow_run_id && (
                <a href={`/mlflow-proxy/get-artifact?path=${encodeURIComponent(edaArtifacts.pdf)}&run_uuid=${encodeURIComponent(resultsData.mlflow_run_id)}`} download="eda.pdf" className="px-3 py-1.5 bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5">
                  <Download size={13} /> EDA PDF
                </a>
              )}
              {edaArtifacts.docx && resultsData?.mlflow_run_id && (
                <a href={`/mlflow-proxy/get-artifact?path=${encodeURIComponent(edaArtifacts.docx)}&run_uuid=${encodeURIComponent(resultsData.mlflow_run_id)}`} download="eda.docx" className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5">
                  <Download size={13} /> Word (.docx)
                </a>
              )}
              {edaArtifacts.html && resultsData?.mlflow_run_id && (
                <a href={`/mlflow-proxy/get-artifact?path=${encodeURIComponent(edaArtifacts.html)}&run_uuid=${encodeURIComponent(resultsData.mlflow_run_id)}`} target="_blank" rel="noopener noreferrer" className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5">
                  <ExternalLink size={13} /> HTML
                </a>
              )}
              {edaArtifacts.yaml && resultsData?.mlflow_run_id && (
                <a href={`/mlflow-proxy/get-artifact?path=${encodeURIComponent(edaArtifacts.yaml)}&run_uuid=${encodeURIComponent(resultsData.mlflow_run_id)}`} download="eda_suggested_config.yaml" className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5">
                  <Code size={13} /> eda_suggested_config.yaml
                </a>
              )}
            </div>
          </div>
          {edaSummary && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="p-3 rounded-xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700">
                  <div className="text-[11px] text-gray-500">Dictamen</div>
                  <div className="text-sm font-bold text-gray-900 dark:text-white">{edaSummary?.readiness?.verdict || 'N/A'}</div>
                </div>
                <div className="p-3 rounded-xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700">
                  <div className="text-[11px] text-gray-500">Imágenes / Clases</div>
                  <div className="text-sm font-bold text-gray-900 dark:text-white">{edaSummary?.total_images ?? 0} / {(edaSummary?.class_names || []).length}</div>
                </div>
                <div className="p-3 rounded-xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700">
                  <div className="text-[11px] text-gray-500">Fugas (SHA-1 / pHash)</div>
                  <div className="text-sm font-bold text-gray-900 dark:text-white">{edaSummary?.data_quality?.cross_split_leak_count ?? 0} / {edaSummary?.data_quality?.near_duplicate_leak_count ?? 0}</div>
                </div>
                <div className="p-3 rounded-xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700">
                  <div className="text-[11px] text-gray-500">Domain Shift (Train-Val)</div>
                  <div className="text-sm font-bold text-gray-900 dark:text-white">{edaSummary?.visual_summary?.domain_shift?.status || 'N/A'}</div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 p-3 rounded-xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 text-xs">
                <span className="font-semibold text-gray-700 dark:text-gray-200">Comparar Delta vs Run ID:</span>
                <input
                  type="text"
                  value={compareRunId}
                  onChange={e => setCompareRunId(e.target.value)}
                  placeholder="Pegar MLflow run_id..."
                  className="px-2.5 py-1 rounded border border-gray-300 dark:border-gray-700 bg-transparent text-xs"
                />
                {compareEdaSummary && (
                  <span className="text-teal-600 dark:text-teal-400 font-mono">
                    Delta Imgs: {(edaSummary?.total_images ?? 0) - (compareEdaSummary?.total_images ?? 0)} | Delta Fugas: {(edaSummary?.data_quality?.cross_split_leak_count ?? 0) - (compareEdaSummary?.data_quality?.cross_split_leak_count ?? 0)}
                  </span>
                )}
              </div>
            </div>
          )}
          {edaPdfBlobUrl ? (
            <iframe src={edaPdfBlobUrl} title={`EDA PDF - ${studyName}`} className="w-full h-[780px] rounded-xl border border-gray-200 dark:border-gray-700 bg-white" />
          ) : (
            <div className="p-8 text-center rounded-xl border border-dashed border-gray-300 dark:border-gray-700 text-xs text-gray-500 dark:text-gray-400">
              EDA PDF aún no disponible en <code>extras/report/eda.pdf</code>.
            </div>
          )}
        </div>
      )}

      {/* ONE-CLICK DEPLOYMENT & EXPORT STUDIO */}
      {activeTab === 'export' && (
        <div className="animate-fade-in">
          <ModelExportDeploymentStudio
            studyId={studyId}
            studyName={studyName}
            modelArchitecture={config?.model || 'yolo11n.pt'}
            accuracyScore={rawAccuracy}
          />
        </div>
      )}
    </div>
  );
};

export default StudyResultsViewer;
