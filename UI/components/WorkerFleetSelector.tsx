import React, { useState, useEffect } from 'react';
import { Server, Cpu, CheckCircle2, Zap, ShieldCheck, Settings2, AlertCircle } from 'lucide-react';

export interface WorkerNodeInfo {
  id: string;
  ip: string;
  name: string;
  friendlyName: string;
  gpuType: string;
  tier: 'ultra' | 'standard' | 'economy';
  status: 'online' | 'busy' | 'offline';
  queues: string[];
  recommended?: boolean;
}

const SHARED_CLUSTER_QUEUES = new Set([
  'managers',
  'gpus',
  'gpus_high',
  'gpus_medium',
  'gpus_low',
  'wyolo_gpu_queue',
]);

const IPV4_QUEUE_REGEX = /^\d+\.\d+\.\d+\.\d+$/;

const STATIC_NODE_METADATA: Record<string, { friendlyName: string; gpuType: string; tier: 'ultra' | 'standard' | 'economy' }> = {
  '192.168.1.72': { friendlyName: 'Estación Titán (Ultra)', gpuType: 'NVIDIA RTX 4090 (24GB)', tier: 'ultra' },
  '192.168.1.79': { friendlyName: 'Estación Rápida 4060', gpuType: 'NVIDIA RTX 4060 (8GB)', tier: 'standard' },
  '192.168.1.68': { friendlyName: 'Nodo Laboratorio CIMA 65', gpuType: 'NVIDIA RTX 3060 (12GB)', tier: 'standard' },
  '192.168.1.65': { friendlyName: 'Nodo Computación 3060', gpuType: 'NVIDIA RTX 3060 (12GB)', tier: 'standard' },
  '192.168.1.73': { friendlyName: 'Nodo Laboratorio CIMA 63', gpuType: 'NVIDIA RTX 3060 (12GB)', tier: 'standard' },
  '192.168.1.82': { friendlyName: 'Nodo CIMA 108', gpuType: 'NVIDIA RTX 3060 (12GB)', tier: 'standard' },
  '192.168.1.50': { friendlyName: 'Nodo CIMA 112', gpuType: 'NVIDIA RTX 3060 (12GB)', tier: 'standard' },
  '192.168.1.54': { friendlyName: 'Nodo CIMA 114', gpuType: 'NVIDIA RTX 3060 (12GB)', tier: 'standard' },
  '192.168.1.40': { friendlyName: 'Estación Dani (3070)', gpuType: 'NVIDIA RTX 3070 (8GB)', tier: 'standard' },
  '192.168.1.46': { friendlyName: 'Estación Tomás', gpuType: 'NVIDIA RTX GPU', tier: 'economy' },
  '192.168.1.110': { friendlyName: 'Estación Yaiza', gpuType: 'NVIDIA RTX GPU', tier: 'economy' },
};

export const extractPrivateQueueFromWorker = (invokerName: string, queues: string[]): string | null => {
  if (
    invokerName.includes('NAS_Train_service') ||
    invokerName.includes('neuralforge-manager') ||
    queues.includes('managers')
  ) {
    return null;
  }

  for (const q of queues) {
    if (typeof q === 'string' && IPV4_QUEUE_REGEX.test(q.trim())) {
      return q.trim();
    }
  }

  for (const q of queues) {
    if (typeof q === 'string' && q.trim() && !SHARED_CLUSTER_QUEUES.has(q.trim())) {
      return q.trim();
    }
  }

  return null;
};

interface WorkerFleetSelectorProps {
  selectedWorkerIp: string;
  onSelectWorker: (ip: string) => void;
  workersApiUrl?: string;
}

export const WorkerFleetSelector: React.FC<WorkerFleetSelectorProps> = ({
  selectedWorkerIp,
  onSelectWorker,
  workersApiUrl
}) => {
  const effectiveWorkersUrl = workersApiUrl || '/control-proxy/workers';

  const [nodes, setNodes] = useState<WorkerNodeInfo[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [expertMode, setExpertMode] = useState<boolean>(false);

  useEffect(() => {
    let isMounted = true;
    const fetchWorkers = async () => {
      try {
        const res = await fetch(effectiveWorkersUrl);
        if (!res.ok) throw new Error('Failed to fetch worker list');
        const data = await res.json();
        
        const workerList: WorkerNodeInfo[] = [];
        if (data.workers && typeof data.workers === 'object') {
          for (const [invokerName, queues] of Object.entries(data.workers)) {
            if (Array.isArray(queues) && queues.length > 0) {
              const privateQueue = extractPrivateQueueFromWorker(invokerName, queues as string[]);
              if (privateQueue) {
                const meta = STATIC_NODE_METADATA[privateQueue] || {
                  friendlyName: `Equipo GPU (${privateQueue})`,
                  gpuType: 'NVIDIA CUDA GPU',
                  tier: 'standard' as const
                };
                workerList.push({
                  id: invokerName,
                  ip: privateQueue,
                  name: invokerName.replace('celery@', ''),
                  friendlyName: meta.friendlyName,
                  gpuType: meta.gpuType,
                  tier: meta.tier,
                  status: 'online',
                  queues: (queues as string[]).filter((q) => q !== privateQueue),
                  recommended: privateQueue === '192.168.1.72' || privateQueue === '192.168.1.68'
                });
              }
            }
          }
        }
        if (isMounted) {
          setNodes(workerList);
          setLoading(false);
          if (!selectedWorkerIp && workerList.length > 0) {
            const defaultNode = workerList.find((n) => n.recommended) || workerList[0];
            onSelectWorker(defaultNode.ip);
          }
        }
      } catch (err) {
        console.warn('Could not load dynamic worker fleet:', err);
        if (isMounted) {
          setNodes([]);
          setLoading(false);
        }
      }
    };

    fetchWorkers();
    return () => { isMounted = false; };
  }, [effectiveWorkersUrl]);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div>
          <label className="block text-sm font-semibold text-gray-900 dark:text-white flex items-center gap-2">
            <Server size={16} className="text-blue-500" />
            ¿Dónde quieres que entrene la IA?
          </label>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Selecciona el equipo con tarjeta gráfica privada para procesar tu modelo.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setExpertMode(!expertMode)}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-lg text-gray-600 dark:text-gray-300 bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors"
          title="Alternar vista técnica de red y colas"
        >
          <Settings2 size={13} className={expertMode ? "text-blue-500" : ""} />
          {expertMode ? "Modo Simple" : "Modo Técnico"}
        </button>
      </div>

      {loading ? (
        <div className="p-4 bg-gray-50 dark:bg-gray-800/40 rounded-xl border border-gray-200 dark:border-gray-700 text-center text-xs text-gray-500">
          Detectando equipos disponibles en el clúster...
        </div>
      ) : nodes.length === 0 ? (
        <div className="p-4 bg-amber-50/60 dark:bg-amber-950/20 rounded-xl border border-amber-200 dark:border-amber-800/60 text-xs text-amber-800 dark:text-amber-300 flex items-center gap-2.5">
          <AlertCircle size={16} className="text-amber-500 shrink-0" />
          <span>
            No hay workers GPU privados en línea actualmente. Cambia a modo <strong>Public</strong> o especifica una cola privada manualmente en Modo Técnico.
          </span>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-60 overflow-y-auto pr-1">
          {nodes.map((node) => {
            const isSelected = selectedWorkerIp === node.ip;
            return (
              <div
                key={node.ip}
                onClick={() => onSelectWorker(node.ip)}
                className={`
                  p-3 rounded-xl border cursor-pointer transition-all duration-200 text-left relative flex flex-col justify-between
                  ${isSelected
                    ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-900/20 ring-2 ring-blue-500/20 shadow-sm'
                    : 'border-gray-200 dark:border-gray-800 hover:border-blue-300 dark:hover:border-gray-700 bg-white dark:bg-gray-900'
                  }
                `}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 mb-1">
                      <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                      <h4 className="text-xs font-bold text-gray-900 dark:text-white truncate">
                        {node.friendlyName}
                      </h4>
                    </div>
                    <p className="text-[11px] text-gray-500 dark:text-gray-400 flex items-center gap-1">
                      <Cpu size={11} className="text-indigo-400 shrink-0" />
                      {node.gpuType}
                    </p>
                  </div>
                  {isSelected && (
                    <CheckCircle2 size={16} className="text-blue-600 dark:text-blue-400 shrink-0" />
                  )}
                </div>

                <div className="mt-2 pt-2 border-t border-gray-100 dark:border-gray-800/60 flex items-center justify-between text-[10px]">
                  {expertMode ? (
                    <div className="flex items-center justify-between w-full font-mono text-gray-500 dark:text-gray-400">
                      <span>Cola: {node.ip}</span>
                      <span className="text-[9px] bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded">
                        {node.name.slice(0, 14)}
                      </span>
                    </div>
                  ) : (
                    <>
                      <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-medium">
                        <ShieldCheck size={11} />
                        Disponible
                      </span>
                      {node.tier === 'ultra' && (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-purple-100 dark:bg-purple-900/30 text-purple-700 dark:text-purple-300 font-semibold text-[9px]">
                          <Zap size={9} />
                          Ultra
                        </span>
                      )}
                      {node.recommended && node.tier !== 'ultra' && (
                        <span className="px-1.5 py-0.5 rounded-full bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300 font-medium text-[9px]">
                          Recomendado
                        </span>
                      )}
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {expertMode && (
        <div className="pt-2 flex items-center gap-2">
          <span className="text-xs text-gray-500 font-mono">Cola / IP Manual:</span>
          <input
            type="text"
            value={selectedWorkerIp}
            onChange={(e) => onSelectWorker(e.target.value.trim())}
            placeholder="192.168.1.xx"
            className="flex-1 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg px-3 py-1.5 text-xs font-mono focus:ring-1 focus:ring-blue-500 outline-none"
          />
        </div>
      )}
    </div>
  );
};

export default WorkerFleetSelector;
