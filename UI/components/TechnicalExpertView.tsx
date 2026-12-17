import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Cpu,
  Database,
  Gauge,
  HardDrive,
  Layers,
  Network,
  Sliders,
  TrendingDown,
  Zap,
} from 'lucide-react';

interface TechnicalExpertViewProps {
  resultsData: any;
  config: any;
  result?: any;
  mlflowDeepLink: string;
}

interface MetricBarItem {
  label: string;
  value: number;
  pct: number;
  colorClass: string;
}

interface LossPairItem {
  name: string;
  train?: number;
  val?: number;
}

const pickNumeric = (src: Record<string, any>, keys: string[]): number | undefined => {
  for (const k of keys) {
    const val = src?.[k];
    if (typeof val === 'number' && Number.isFinite(val)) return val;
  }
  return undefined;
};

export const TechnicalExpertView: React.FC<TechnicalExpertViewProps> = ({
  resultsData,
  config,
  result,
  mlflowDeepLink,
}) => {
  const [annexCharts, setAnnexCharts] = useState<Array<{ name: string; url: string }>>([]);
  const runId = String(resultsData?.mlflow_run_id || '');

  useEffect(() => {
    if (!runId) {
      setAnnexCharts([]);
      return;
    }
    let cancelled = false;
    fetch(`/mlflow-proxy/api/2.0/mlflow/artifacts/list?run_id=${encodeURIComponent(runId)}&path=extras/report`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data || !Array.isArray(data.files)) return;
        const charts = data.files
          .filter((f: any) => !f.is_dir && /\.png$/i.test(String(f.path || '')))
          .map((f: any) => {
            const p = String(f.path);
            return {
              name: p.split('/').pop() || p,
              url: `/mlflow-proxy/get-artifact?path=${encodeURIComponent(p)}&run_uuid=${encodeURIComponent(runId)}`,
            };
          });
        setAnnexCharts(charts);
      })
      .catch(() => {
        if (!cancelled) setAnnexCharts([]);
      });
    return () => {
      cancelled = true;
    };
  }, [runId]);

  const metrics = useMemo<Record<string, any>>(
    () => resultsData?.real_metrics || resultsData || {},
    [resultsData]
  );

  const performanceBars = useMemo<MetricBarItem[]>(() => {
    const candidates: Array<{ label: string; keys: string[]; color: string }> = [
      { label: 'Fitness / Precisión Principal', keys: ['fitness', 'accuracy'], color: 'bg-blue-500' },
      { label: 'Accuracy Top-1', keys: ['metrics/accuracy_top1', 'metrics-accuracy-top1'], color: 'bg-indigo-500' },
      { label: 'Accuracy Top-5', keys: ['metrics/accuracy_top5', 'metrics-accuracy-top5'], color: 'bg-violet-500' },
      { label: 'Precision (B)', keys: ['metrics/precisionB', 'metrics/precision(B)', 'metrics-precision-b'], color: 'bg-emerald-500' },
      { label: 'Recall (B)', keys: ['metrics/recallB', 'metrics/recall(B)', 'metrics-recall-b'], color: 'bg-teal-500' },
      { label: 'mAP@50 (B)', keys: ['metrics/mAP50B', 'metrics/mAP50(B)', 'metrics-map50-b'], color: 'bg-cyan-500' },
      { label: 'mAP@50-95 (B)', keys: ['metrics/mAP50-95B', 'metrics/mAP50-95(B)', 'metrics-map50-95-b'], color: 'bg-sky-500' },
      { label: 'mAP@50 Mask (M)', keys: ['metrics/mAP50M', 'metrics/mAP50(M)', 'metrics-map50-m'], color: 'bg-fuchsia-500' },
    ];
    const items: MetricBarItem[] = [];
    for (const c of candidates) {
      const val = pickNumeric(metrics, c.keys) ?? pickNumeric(resultsData || {}, c.keys);
      if (val !== undefined) {
        items.push({
          label: c.label,
          value: val,
          pct: Math.max(0, Math.min(100, val * 100)),
          colorClass: c.color,
        });
      }
    }
    return items;
  }, [metrics, resultsData]);

  const lossPairs = useMemo<LossPairItem[]>(() => {
    const defs = [
      { name: 'Total / Clasificación', t: ['train/loss'], v: ['val/loss'] },
      { name: 'Box Loss (Localización)', t: ['train/box_loss'], v: ['val/box_loss'] },
      { name: 'Class Loss (Categoría)', t: ['train/cls_loss'], v: ['val/cls_loss'] },
      { name: 'DFL Loss (Distribución)', t: ['train/dfl_loss'], v: ['val/dfl_loss'] },
      { name: 'Seg Loss (Máscara)', t: ['train/seg_loss'], v: ['val/seg_loss'] },
    ];
    return defs
      .map((d) => ({
        name: d.name,
        train: pickNumeric(metrics, d.t),
        val: pickNumeric(metrics, d.v),
      }))
      .filter((item) => item.train !== undefined || item.val !== undefined);
  }, [metrics]);

  const maxLoss = useMemo(
    () => Math.max(0.1, ...lossPairs.flatMap((l) => [l.train ?? 0, l.val ?? 0])),
    [lossPairs]
  );

  const systemStats = useMemo(() => {
    const cpu = pickNumeric(metrics, ['system/cpu_utilization_percentage']);
    const ramPct = pickNumeric(metrics, ['system/system_memory_usage_percentage']);
    const ramMb = pickNumeric(metrics, ['system/system_memory_usage_megabytes']);
    const gpuPct = pickNumeric(metrics, ['system/gpu_0_utilization_percentage']);
    const vramPct = pickNumeric(metrics, ['system/gpu_0_memory_usage_percentage']);
    const vramMb = pickNumeric(metrics, ['system/gpu_0_memory_usage_megabytes']);
    const powerW = pickNumeric(metrics, ['system/gpu_0_power_usage_watts']);
    const diskPct = pickNumeric(metrics, ['system/disk_usage_percentage']);
    const netRx = pickNumeric(metrics, ['system/network_receive_megabytes']);
    const netTx = pickNumeric(metrics, ['system/network_transmit_megabytes']);
    return { cpu, ramPct, ramMb, gpuPct, vramPct, vramMb, powerW, diskPct, netRx, netTx };
  }, [metrics]);

  const lrValues = useMemo(() => {
    return ['lr/pg0', 'lr/pg1', 'lr/pg2']
      .map((k) => ({ key: k, val: pickNumeric(metrics, [k]) }))
      .filter((x) => x.val !== undefined);
  }, [metrics]);

  const bestParams = result?.best_params || config?.sweeper?.search_space || {};

  return (
    <div className="space-y-4">
      {/* 1. Performance Metrics Bar Chart */}
      <div className="p-4 bg-gray-50 dark:bg-gray-800/50 rounded-xl border border-gray-200 dark:border-gray-700">
        <div className="flex items-center justify-between mb-3">
          <span className="font-bold text-gray-800 dark:text-gray-200 flex items-center gap-2 text-xs">
            <Gauge size={15} className="text-blue-500" />
            Gráfica de Métricas de Rendimiento (Escala 0% – 100%)
          </span>
          <a
            href={mlflowDeepLink}
            target="_blank"
            rel="noreferrer"
            className="text-[11px] text-blue-600 dark:text-blue-400 hover:underline font-semibold"
          >
            Abrir Run en MLflow →
          </a>
        </div>

        {performanceBars.length > 0 ? (
          <div className="space-y-2.5">
            {performanceBars.map((item) => (
              <div key={item.label} className="space-y-1">
                <div className="flex justify-between text-[11px]">
                  <span className="font-medium text-gray-700 dark:text-gray-300">{item.label}</span>
                  <span className="font-mono font-bold text-gray-900 dark:text-white">
                    {item.pct.toFixed(2)}% <span className="text-gray-400 font-normal">({item.value.toFixed(4)})</span>
                  </span>
                </div>
                <div className="w-full h-2.5 bg-gray-200 dark:bg-gray-700 rounded-full overflow-hidden">
                  <div
                    className={`h-full ${item.colorClass} rounded-full transition-all duration-500`}
                    style={{ width: `${Math.max(item.pct, 1.5)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-gray-500 dark:text-gray-400">
            No se registraron métricas escalares de rendimiento en este trial.
          </p>
        )}

        {result?.best_value !== undefined && (
          <div className="mt-3 pt-2.5 border-t border-gray-200/70 dark:border-gray-700/70 flex items-center justify-between text-[11px]">
            <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
              Mejor Valor Histórico Optuna ({config?.sweeper?.fitness || 'fitness'}):
            </span>
            <span className="px-2 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300 font-mono font-bold">
              {(Number(result.best_value) * 100).toFixed(2)}% ({Number(result.best_value).toFixed(4)})
            </span>
          </div>
        )}
      </div>

      {/* 2. Train vs Validation Loss Chart */}
      {lossPairs.length > 0 && (
        <div className="p-4 bg-gray-50 dark:bg-gray-800/50 rounded-xl border border-gray-200 dark:border-gray-700">
          <div className="flex items-center justify-between mb-3">
            <span className="font-bold text-gray-800 dark:text-gray-200 flex items-center gap-2 text-xs">
              <TrendingDown size={15} className="text-amber-500" />
              Comparativa de Pérdidas (Train vs Validation)
            </span>
            <div className="flex items-center gap-3 text-[10px] text-gray-500 dark:text-gray-400">
              <span className="flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-sm bg-blue-500 inline-block" /> Train
              </span>
              <span className="flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-sm bg-amber-500 inline-block" /> Val
              </span>
            </div>
          </div>
          <div className="space-y-3">
            {lossPairs.map((lp) => {
              const tPct = lp.train !== undefined ? Math.min(100, (lp.train / maxLoss) * 100) : 0;
              const vPct = lp.val !== undefined ? Math.min(100, (lp.val / maxLoss) * 100) : 0;
              return (
                <div key={lp.name} className="space-y-1">
                  <div className="flex justify-between text-[11px]">
                    <span className="font-medium text-gray-700 dark:text-gray-300">{lp.name}</span>
                    <span className="font-mono text-gray-600 dark:text-gray-300">
                      Train: <strong>{lp.train !== undefined ? lp.train.toFixed(4) : '—'}</strong> · Val:{' '}
                      <strong>{lp.val !== undefined ? lp.val.toFixed(4) : '—'}</strong>
                    </span>
                  </div>
                  <div className="space-y-1">
                    {lp.train !== undefined && (
                      <div className="w-full h-2 bg-gray-200 dark:bg-gray-700 rounded-full overflow-hidden">
                        <div className="h-full bg-blue-500 rounded-full" style={{ width: `${Math.max(tPct, 2)}%` }} />
                      </div>
                    )}
                    {lp.val !== undefined && (
                      <div className="w-full h-2 bg-gray-200 dark:bg-gray-700 rounded-full overflow-hidden">
                        <div className="h-full bg-amber-500 rounded-full" style={{ width: `${Math.max(vPct, 2)}%` }} />
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 3. Hardware & Cluster Telemetry */}
      <div className="p-4 bg-gray-50 dark:bg-gray-800/50 rounded-xl border border-gray-200 dark:border-gray-700">
        <div className="flex items-center justify-between mb-3">
          <span className="font-bold text-gray-800 dark:text-gray-200 flex items-center gap-2 text-xs">
            <Cpu size={15} className="text-purple-500" />
            Telemetría de Hardware y Cómputo (Nodo GPU)
          </span>
          {systemStats.powerW !== undefined && (
            <span className="text-[11px] font-mono text-amber-600 dark:text-amber-400 flex items-center gap-1">
              <Zap size={12} /> {systemStats.powerW.toFixed(1)} W
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[11px]">
          {[
            {
              label: 'Uso GPU',
              pct: systemStats.gpuPct,
              detail: systemStats.gpuPct !== undefined ? `${systemStats.gpuPct.toFixed(1)}%` : 'N/A',
              color: 'bg-purple-500',
              icon: <Activity size={12} className="text-purple-500" />,
            },
            {
              label: 'Memoria VRAM GPU',
              pct: systemStats.vramPct,
              detail:
                systemStats.vramPct !== undefined
                  ? `${systemStats.vramPct.toFixed(1)}% (${systemStats.vramMb?.toFixed(0) ?? '—'} MB)`
                  : 'N/A',
              color: 'bg-indigo-500',
              icon: <Layers size={12} className="text-indigo-500" />,
            },
            {
              label: 'Uso CPU',
              pct: systemStats.cpu,
              detail: systemStats.cpu !== undefined ? `${systemStats.cpu.toFixed(1)}%` : 'N/A',
              color: 'bg-sky-500',
              icon: <Cpu size={12} className="text-sky-500" />,
            },
            {
              label: 'Memoria RAM Sistema',
              pct: systemStats.ramPct,
              detail:
                systemStats.ramPct !== undefined
                  ? `${systemStats.ramPct.toFixed(1)}% (${systemStats.ramMb?.toFixed(0) ?? '—'} MB)`
                  : 'N/A',
              color: 'bg-teal-500',
              icon: <Database size={12} className="text-teal-500" />,
            },
            {
              label: 'Almacenamiento Disco',
              pct: systemStats.diskPct,
              detail: systemStats.diskPct !== undefined ? `${systemStats.diskPct.toFixed(1)}%` : 'N/A',
              color: 'bg-slate-500',
              icon: <HardDrive size={12} className="text-slate-500" />,
            },
          ].map((stat) => (
            <div key={stat.label} className="p-2.5 bg-white dark:bg-gray-900/70 rounded-lg border border-gray-200/70 dark:border-gray-700/70">
              <div className="flex justify-between items-center mb-1.5">
                <span className="flex items-center gap-1.5 text-gray-600 dark:text-gray-300 font-medium">
                  {stat.icon}
                  {stat.label}
                </span>
                <span className="font-mono font-semibold text-gray-900 dark:text-gray-100">{stat.detail}</span>
              </div>
              <div className="w-full h-1.5 bg-gray-200 dark:bg-gray-700 rounded-full overflow-hidden">
                <div
                  className={`h-full ${stat.color} rounded-full`}
                  style={{ width: `${Math.max(0, Math.min(100, stat.pct ?? 0))}%` }}
                />
              </div>
            </div>
          ))}

          {(systemStats.netRx !== undefined || systemStats.netTx !== undefined) && (
            <div className="p-2.5 bg-white dark:bg-gray-900/70 rounded-lg border border-gray-200/70 dark:border-gray-700/70 flex flex-col justify-center">
              <span className="flex items-center gap-1.5 text-gray-600 dark:text-gray-300 font-medium mb-1">
                <Network size={12} className="text-emerald-500" />
                Tráfico de Red del Contenedor
              </span>
              <div className="font-mono text-gray-800 dark:text-gray-200 flex justify-between">
                <span>RX: {systemStats.netRx?.toFixed(3) ?? '0.000'} MB</span>
                <span>TX: {systemStats.netTx?.toFixed(3) ?? '0.000'} MB</span>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 4. Hyperparameters & Optuna Configuration Cards */}
      <div className="p-4 bg-gray-50 dark:bg-gray-800/50 rounded-xl border border-gray-200 dark:border-gray-700">
        <div className="flex items-center justify-between mb-3">
          <span className="font-bold text-gray-800 dark:text-gray-200 flex items-center gap-2 text-xs">
            <Sliders size={15} className="text-indigo-500" />
            Hiperparámetros Efectivos y Configuración del Estudio
          </span>
          <span className="text-[10px] px-2 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-900/40 text-indigo-700 dark:text-indigo-300 font-semibold uppercase">
            {config?.task || config?.style || 'YOLO'}
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-[11px] mb-3">
          {[
            { k: 'Arquitectura', v: String(config?.model || 'N/A') },
            { k: 'Épocas', v: String(config?.train?.epochs ?? 'N/A') },
            { k: 'Resolución (imgsz)', v: `${config?.train?.imgsz ?? 640} px` },
            { k: 'Batch Size', v: config?.train?.batch === -1 ? 'AutoBatch GPU' : String(config?.train?.batch ?? 'Auto') },
            { k: 'Optimizador / LR', v: config?.train?.optimizer || 'Auto (SGD/AdamW)' },
            { k: 'Algoritmo Sweeper', v: `${config?.sweeper?.algorithm || 'optuna'} (${config?.sweeper?.sampler || 'TPE'})` },
          ].map((item) => (
            <div key={item.k} className="p-2 bg-white dark:bg-gray-900/70 rounded-lg border border-gray-200/70 dark:border-gray-700/70">
              <div className="text-[10px] text-gray-400">{item.k}</div>
              <div className="font-mono font-semibold text-gray-900 dark:text-gray-100 truncate" title={item.v}>
                {item.v}
              </div>
            </div>
          ))}
        </div>

        <div className="space-y-1.5 text-[11px] bg-white dark:bg-gray-900/70 p-3 rounded-lg border border-gray-200/70 dark:border-gray-700/70">
          <div className="flex justify-between gap-2">
            <span className="text-gray-500">Dataset:</span>
            <span className="font-mono text-gray-800 dark:text-gray-200 truncate">{config?.train?.data || 'N/A'}</span>
          </div>
          {lrValues.length > 0 && (
            <div className="flex justify-between gap-2">
              <span className="text-gray-500">Learning Rates Finales:</span>
              <span className="font-mono text-gray-800 dark:text-gray-200">
                {lrValues.map((l) => `${l.key.replace('lr/', '')}=${l.val?.toExponential(2)}`).join(' · ')}
              </span>
            </div>
          )}
          {Object.keys(bestParams).length > 0 && (
            <div className="pt-1.5 mt-1.5 border-t border-gray-200/60 dark:border-gray-700/60">
              <div className="text-gray-500 mb-1">Parámetros Optimizados / Espacio de Búsqueda:</div>
              <div className="flex flex-wrap gap-1.5">
                {Object.entries(bestParams).map(([pk, pv]) => (
                  <span
                    key={pk}
                    className="px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300 font-mono text-[10px]"
                  >
                    {pk}: {typeof pv === 'object' ? JSON.stringify(pv) : String(pv)}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {annexCharts.length > 0 && (
        <div className="bg-gray-50 dark:bg-gray-800/40 rounded-xl p-4 border border-gray-200 dark:border-gray-700/70">
          <div className="flex items-center justify-between mb-3">
            <h5 className="text-xs font-bold uppercase tracking-wider text-gray-600 dark:text-gray-300 flex items-center gap-2">
              <Activity size={14} className="text-cyan-500" />
              Gráficos del Anexo D y Auditoría ({annexCharts.length})
            </h5>
            <span className="text-[10px] font-mono text-gray-400">MLflow extras/report/*.png</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {annexCharts.map((ch) => (
              <a
                key={ch.name}
                href={ch.url}
                target="_blank"
                rel="noopener noreferrer"
                className="group block bg-white dark:bg-gray-900 rounded-lg border border-gray-200 dark:border-gray-700 overflow-hidden hover:border-cyan-500 transition-colors"
              >
                <div className="aspect-[16/10] bg-slate-950 flex items-center justify-center p-1">
                  <img
                    src={ch.url}
                    alt={ch.name}
                    className="max-h-full max-w-full object-contain"
                    loading="lazy"
                  />
                </div>
                <div className="px-2.5 py-1.5 text-[11px] font-mono text-gray-600 dark:text-gray-300 truncate group-hover:text-cyan-500">
                  {ch.name}
                </div>
              </a>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
