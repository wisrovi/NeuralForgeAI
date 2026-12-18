import React, { useEffect, useState } from 'react';
import {
  Activity,
  Server,
  Database,
  Layers,
  ArrowUpRight,
  ArrowDownRight,
  Clock,
  RefreshCw,
  XCircle,
  Loader2,
  CheckCircle2,
  AlertCircle,
  FileText,
} from 'lucide-react';
import { DASHBOARD_API_CONFIG } from '../constants';

interface DashboardState {
  isOnline: boolean;
  activeWorkers: string;
  workerTrend: string;
  gatewayCpu: string;
  gatewayRamSub: string;
  queueDepth: string;
  queueSub: string;
  diskUsed: string;
  diskSub: string;
  redisMemory: string;
  ramLoadPercent: number;
  ramUsageText: string;
  diskFreeText: string;
  diskLoadPercent: number;
  estCompletion: string;
  activeJobs: ActiveJob[];
}

interface ActiveJob {
  id: string;
  name: string;
  worker: string;
  state: string;
  argsPreview: string;
}

const CANCELLABLE_JOB_STATES = new Set(['PENDING', 'SCHEDULED', 'STARTED', 'RUNNING']);

const isManagerWorker = (workerName: string, queues: unknown): boolean => {
  if (workerName.includes('NAS_Train_service') || workerName.includes('neuralforge-manager')) {
    return true;
  }
  if (Array.isArray(queues) && queues.includes('managers')) {
    return true;
  }
  return false;
};

const INITIAL_STATE: DashboardState = {
  isOnline: false,
  activeWorkers: '0 Active',
  workerTrend: 'Checking cluster...',
  gatewayCpu: 'N/A',
  gatewayRamSub: 'API host telemetry',
  queueDepth: '0',
  queueSub: '0 running • 0 queued',
  diskUsed: 'N/A',
  diskSub: 'Host storage telemetry',
  redisMemory: 'Disconnected',
  ramLoadPercent: 0,
  ramUsageText: 'N/A',
  diskFreeText: 'N/A',
  diskLoadPercent: 0,
  estCompletion: 'Idle',
  activeJobs: [],
};

const DashboardHome: React.FC = () => {
  const [data, setData] = useState<DashboardState>(INITIAL_STATE);
  const [loading, setLoading] = useState(true);
  const [lastUpdated, setLastUpdated] = useState<Date>(new Date());
  const [openingPdf, setOpeningPdf] = useState(false);
  const [openingEdaPdf, setOpeningEdaPdf] = useState(false);

  const openLatestMlflowPdf = async (isEda: boolean) => {
    const setFlag = isEda ? setOpeningEdaPdf : setOpeningPdf;
    setFlag(true);
    try {
      const expRes = await fetch('/mlflow-proxy/api/2.0/mlflow/experiments/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ max_results: 500 }),
      });
      const expData = await expRes.json();
      const expIds = (expData?.experiments || []).map((e: any) => e.experiment_id).filter(Boolean);
      if (expIds.length === 0) throw new Error('No MLflow experiments found.');

      const runsRes = await fetch('/mlflow-proxy/api/2.0/mlflow/runs/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          experiment_ids: expIds,
          max_results: 15,
          order_by: ['attributes.start_time DESC'],
        }),
      });
      const runsData = await runsRes.json();
      const runs = runsData?.runs || [];
      for (const r of runs) {
        const runId = r?.info?.run_id;
        if (!runId) continue;
        const artRes = await fetch(`/mlflow-proxy/api/2.0/mlflow/artifacts/list?run_id=${encodeURIComponent(runId)}&path=extras/report`);
        if (!artRes.ok) continue;
        const artData = await artRes.json();
        const pdfEntry = (artData?.files || []).find((f: any) => {
          const p = String(f.path || '');
          const base = p.split('/').pop() || '';
          if (f.is_dir || !p.endsWith('.pdf')) return false;
          return isEda ? base === 'eda.pdf' : base !== 'eda.pdf';
        });
        if (pdfEntry) {
          const pdfResp = await fetch(`/mlflow-proxy/get-artifact?path=${encodeURIComponent(pdfEntry.path)}&run_uuid=${encodeURIComponent(runId)}`);
          if (!pdfResp.ok) continue;
          const rawBlob = await pdfResp.blob();
          const pdfBlob = new Blob([rawBlob], { type: 'application/pdf' });
          const blobUrl = URL.createObjectURL(pdfBlob);
          window.open(blobUrl, '_blank', 'noopener,noreferrer');
          return;
        }
      }
      alert(isEda ? 'No se encontró ningún EDA PDF reciente en MLflow.' : 'No se encontró ningún informe PDF reciente en MLflow.');
    } catch (err: any) {
      alert(`Error al abrir el último PDF: ${err?.message || err}`);
    } finally {
      setFlag(false);
    }
  };
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [actionBanner, setActionBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const fetchData = async (configKey: keyof typeof DASHBOARD_API_CONFIG) => {
    const config = DASHBOARD_API_CONFIG[configKey];
    try {
      const options: RequestInit = {
        method: config.method,
        headers: { 'Content-Type': 'application/json' },
      };
      if (config.method !== 'GET' && (config as any).payload) {
        options.body = JSON.stringify((config as any).payload);
      }
      const res = await fetch(config.url, options);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return { ok: true, payload: await res.json() };
    } catch (e) {
      console.warn(`Failed to fetch ${configKey}`, e);
      return { ok: false, payload: {} };
    }
  };

  const fetchAllGranularData = async () => {
    setLoading(true);
    try {
      const [workersRes, tasksRes, healthRes] = await Promise.all([
        fetchData('activeWorkers'),
        fetchData('activeJobs'),
        fetchData('storageUsed'),
      ]);

      const workersData = workersRes.payload || {};
      const tasksData = tasksRes.payload || {};
      const healthData = healthRes.payload || {};
      const isApiOnline = Boolean(healthRes.ok && healthData.status === 'ok');

      // Exclude manager nodes (NAS_Train_service, neuralforge-manager, 'managers' queue) from GPU count
      const rawWorkersMap =
        workersRes.ok && workersData.workers && typeof workersData.workers === 'object'
          ? Object.entries(workersData.workers)
          : [];
      const gpuWorkerEntries = rawWorkersMap.filter(
        ([workerName, queues]) => !isManagerWorker(workerName, queues)
      );
      const activeWorkersCount = gpuWorkerEntries.length;

      const totalQueued = typeof tasksData.total_queued === 'number' ? tasksData.total_queued : 0;
      const runningJobsRaw = Array.isArray(tasksData.running) ? tasksData.running : [];

      const mappedJobs: ActiveJob[] = runningJobsRaw
        .filter((job: any) => Boolean(job && job.id))
        .map((job: any) => ({
          id: String(job.id),
          name: String(job.name || 'Training Task'),
          worker: String(job.worker || 'Unassigned').replace(/^celery@/, ''),
          state: String(job.state || 'RUNNING').toUpperCase(),
          argsPreview: String(job.args || ''),
        }));

      const sys = healthData.system;
      const ramPct =
        sys && sys.memory_total_gb > 0
          ? Math.min(100, Math.round((sys.memory_used_gb / sys.memory_total_gb) * 100))
          : 0;
      const diskPct = sys && typeof sys.disk_used_percent === 'number' ? sys.disk_used_percent : 0;

      setData({
        isOnline: isApiOnline,
        activeWorkers: `${activeWorkersCount} Active`,
        workerTrend: !isApiOnline
          ? 'API Offline'
          : activeWorkersCount > 0
            ? 'GPU Fleet Ready'
            : 'No GPU Workers Online',
        gatewayCpu: sys ? `${sys.cpu_percent}%` : 'N/A',
        gatewayRamSub: sys
          ? `RAM: ${sys.memory_used_gb} / ${sys.memory_total_gb} GB`
          : 'API host telemetry',
        queueDepth: `${totalQueued}`,
        queueSub: `${mappedJobs.length} running • ${totalQueued} queued`,
        diskUsed: sys ? `${sys.disk_used_percent}%` : 'N/A',
        diskSub: sys
          ? `${sys.disk_free_gb} GB free of ${sys.disk_total_gb} GB`
          : 'Host disk telemetry',
        redisMemory: healthData.redis_metrics?.used_memory_human
          ? `${healthData.redis_metrics.used_memory_human} (${healthData.redis_metrics.connected_clients ?? 0} clients)`
          : healthData.redis === 'connected'
            ? 'Connected'
            : 'Offline',
        ramLoadPercent: ramPct,
        ramUsageText: sys ? `${sys.memory_used_gb} / ${sys.memory_total_gb} GB (${ramPct}%)` : 'N/A',
        diskFreeText: sys ? `${sys.disk_free_gb} GB Free` : 'N/A',
        diskLoadPercent: diskPct,
        estCompletion: mappedJobs.length > 0 || totalQueued > 0 ? 'Active Workload' : 'Idle',
        activeJobs: mappedJobs,
      });

      setLastUpdated(new Date());
    } catch (err) {
      console.error('Dashboard Sync Error', err);
      setData((prev) => ({
        ...prev,
        isOnline: false,
        activeWorkers: '0 Active',
        workerTrend: 'API Offline',
      }));
    } finally {
      setLoading(false);
    }
  };

  const handleCancelStudy = async (studyId: string) => {
    if (!studyId || cancellingId) return;
    setCancellingId(studyId);
    setActionBanner(null);
    try {
      const res = await fetch(`/control-proxy/study/${encodeURIComponent(studyId)}/cancel`, {
        method: 'POST',
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg =
          typeof payload.detail === 'string'
            ? payload.detail
            : `Failed to cancel study (HTTP ${res.status})`;
        throw new Error(msg);
      }
      setActionBanner({
        type: 'success',
        text: `Cancellation requested for study ${studyId.slice(0, 8)}...`,
      });
      await fetchAllGranularData();
    } catch (err: any) {
      setActionBanner({
        type: 'error',
        text: err?.message || 'Could not cancel study.',
      });
    } finally {
      setCancellingId(null);
    }
  };

  useEffect(() => {
    fetchAllGranularData();
    const interval = setInterval(fetchAllGranularData, 30000);
    return () => clearInterval(interval);
  }, []);

  return (
    <div className="p-2 md:p-6 max-w-7xl mx-auto space-y-6 animate-fade-in-up">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-2">
        <div>
          <h2 className="text-2xl font-bold text-gray-900 dark:text-white">Dashboard Overview</h2>
          <div className="flex items-center gap-2 mt-1">
            <p className="text-gray-500 dark:text-gray-400 text-sm">
              Real-time telemetry from distributed GPU workers and API Gateway
            </p>
          </div>
        </div>

        <div className="flex items-center gap-4 mt-4 md:mt-0">
          <span className="text-xs text-gray-400 hidden md:inline">
            Last updated: {lastUpdated.toLocaleTimeString()}
          </span>
          <button
            type="button"
            onClick={() => openLatestMlflowPdf(false)}
            disabled={openingPdf}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-medium shadow-sm transition-colors disabled:opacity-60 cursor-pointer"
            title="Abrir Último Informe PDF desde MLflow"
          >
            {openingPdf ? <Loader2 size={14} className="animate-spin" /> : <FileText size={14} />}
            <span>Abrir Último Informe PDF</span>
          </button>
          <button
            type="button"
            onClick={() => openLatestMlflowPdf(true)}
            disabled={openingEdaPdf}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-medium shadow-sm transition-colors disabled:opacity-60 cursor-pointer"
            title="Abrir Último EDA del Dataset (PDF) desde MLflow"
          >
            {openingEdaPdf ? <Loader2 size={14} className="animate-spin" /> : <FileText size={14} />}
            <span>Abrir Último EDA (PDF)</span>
          </button>
          <button
            onClick={fetchAllGranularData}
            disabled={loading}
            className="p-2 rounded-lg bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors"
            title="Refresh Data"
          >
            <RefreshCw size={18} className={`text-gray-600 dark:text-gray-300 ${loading ? 'animate-spin' : ''}`} />
          </button>
          {data.isOnline ? (
            <div className="flex items-center gap-2 px-3 py-1 bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-400 rounded-full text-xs font-mono font-medium border border-green-200 dark:border-green-800">
              <div className="w-2 h-2 bg-green-500 rounded-full animate-pulse"></div>
              SYSTEM ONLINE
            </div>
          ) : (
            <div className="flex items-center gap-2 px-3 py-1 bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-400 rounded-full text-xs font-mono font-medium border border-red-200 dark:border-red-800">
              <div className="w-2 h-2 bg-red-500 rounded-full"></div>
              API OFFLINE
            </div>
          )}
        </div>
      </div>

      {actionBanner && (
        <div
          className={`p-3.5 rounded-xl border text-xs flex items-center justify-between gap-3 ${
            actionBanner.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-800 text-red-800 dark:text-red-200'
          }`}
        >
          <div className="flex items-center gap-2">
            {actionBanner.type === 'success' ? <CheckCircle2 size={16} /> : <AlertCircle size={16} />}
            <span>{actionBanner.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionBanner(null)}
            className="text-xs underline opacity-80 hover:opacity-100"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* 1. Metric Cards Section */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <MetricCard
          title="GPU Workers"
          value={data.activeWorkers}
          subValue={data.workerTrend}
          icon={<Server size={20} className="text-blue-500" />}
          trend={data.isOnline && data.activeWorkers !== '0 Active' ? 'up' : 'neutral'}
          loading={loading}
        />
        <MetricCard
          title="Gateway CPU Load"
          value={data.gatewayCpu}
          subValue={data.gatewayRamSub}
          icon={<Activity size={20} className="text-purple-500" />}
          trend="neutral"
          loading={loading}
        />
        <MetricCard
          title="Queue Depth"
          value={data.queueDepth}
          subValue={data.queueSub}
          icon={<Layers size={20} className="text-amber-500" />}
          trend="neutral"
          loading={loading}
        />
        <MetricCard
          title="Host Disk Usage"
          value={data.diskUsed}
          subValue={data.diskSub}
          icon={<Database size={20} className="text-emerald-500" />}
          trend="neutral"
          loading={loading}
        />
      </div>

      {/* Main Content Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* 2. Active Jobs List */}
        <div className="lg:col-span-2 bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 p-6 shadow-sm">
          <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-4">Active Training Jobs</h3>
          <div className="space-y-4">
            {loading && data.activeJobs.length === 0 ? (
              Array(2)
                .fill(0)
                .map((_, i) => (
                  <div key={i} className="h-20 bg-gray-50 dark:bg-gray-800/50 rounded-lg animate-pulse" />
                ))
            ) : data.activeJobs.length === 0 ? (
              <div className="p-8 text-center bg-gray-50 dark:bg-gray-800/30 rounded-xl border border-dashed border-gray-200 dark:border-gray-800">
                <p className="text-sm font-medium text-gray-600 dark:text-gray-400">
                  No active training studies or worker tasks running right now.
                </p>
              </div>
            ) : (
              data.activeJobs.map((job) => {
                const canCancel = CANCELLABLE_JOB_STATES.has(job.state);
                const isCancelling = cancellingId === job.id;
                return (
                  <div
                    key={job.id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 bg-gray-50 dark:bg-gray-800/50 rounded-lg border border-gray-100 dark:border-gray-800 group hover:border-blue-500/30 transition-colors"
                  >
                    <div className="flex items-center gap-4 min-w-0">
                      <div className="w-10 h-10 rounded-lg bg-blue-100 dark:bg-blue-900/20 flex items-center justify-center text-blue-600 dark:text-blue-400 font-bold text-xs shrink-0">
                        GPU
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <h4 className="font-medium text-gray-900 dark:text-white text-sm truncate">{job.name}</h4>
                          <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300">
                            {job.state}
                          </span>
                        </div>
                        <p className="text-xs text-gray-500 dark:text-gray-400 font-mono truncate">
                          ID: {job.id.slice(0, 12)}... • Worker: {job.worker}
                        </p>
                      </div>
                    </div>

                    {canCancel && (
                      <button
                        type="button"
                        onClick={() => handleCancelStudy(job.id)}
                        disabled={isCancelling}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-red-50 hover:bg-red-100 dark:bg-red-950/40 dark:hover:bg-red-900/60 text-red-600 dark:text-red-300 border border-red-200 dark:border-red-800 transition-colors shrink-0 disabled:opacity-50"
                      >
                        {isCancelling ? <Loader2 size={14} className="animate-spin" /> : <XCircle size={14} />}
                        <span>Cancel Study</span>
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* 3. Infrastructure Status Panel */}
        <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 p-6 shadow-sm flex flex-col">
          <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-4">Infrastructure</h3>

          <div className="space-y-6 flex-1">
            <div className="space-y-1.5">
              <div className="flex justify-between text-sm">
                <span className="text-gray-600 dark:text-gray-400">Redis Broker Memory</span>
                <span className="text-gray-900 dark:text-white font-mono text-xs">
                  {loading ? '...' : data.redisMemory}
                </span>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex justify-between text-sm">
                <span className="text-gray-600 dark:text-gray-400">Gateway RAM Usage</span>
                <span className="text-gray-900 dark:text-white font-mono text-xs">
                  {loading ? '...' : data.ramUsageText}
                </span>
              </div>
              <div className="w-full bg-gray-200 dark:bg-gray-800 rounded-full h-2">
                <div
                  className="bg-blue-500 h-2 rounded-full transition-all duration-700"
                  style={{ width: `${data.ramLoadPercent}%` }}
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex justify-between text-sm">
                <span className="text-gray-600 dark:text-gray-400">Host Disk Capacity</span>
                <span className="text-gray-900 dark:text-white font-mono text-xs">
                  {loading ? '...' : data.diskFreeText}
                </span>
              </div>
              <div className="w-full bg-gray-200 dark:bg-gray-800 rounded-full h-2">
                <div
                  className="bg-emerald-500 h-2 rounded-full transition-all duration-700"
                  style={{ width: `${data.diskLoadPercent}%` }}
                />
              </div>
            </div>

            <div className="pt-6 border-t border-gray-100 dark:border-gray-800">
              <div className="flex items-center gap-3 mb-2">
                <Clock size={16} className="text-gray-400" />
                <span className="text-sm font-medium text-gray-700 dark:text-gray-300">Cluster Workload State</span>
              </div>
              <p className="text-2xl font-bold text-gray-900 dark:text-white font-mono">
                {loading ? '--:--' : data.estCompletion}
              </p>
              <p className="text-xs text-gray-500">Live Celery & Redis queue status</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

const MetricCard: React.FC<{
  title: string;
  value: string;
  subValue: string;
  icon: React.ReactNode;
  trend?: 'up' | 'down' | 'neutral';
  loading: boolean;
}> = ({ title, value, subValue, icon, trend, loading }) => (
  <div className="bg-white dark:bg-gray-900 p-5 rounded-xl border border-gray-200 dark:border-gray-800 shadow-sm hover:shadow-md transition-shadow">
    <div className="flex justify-between items-start mb-4">
      <div className="p-2 bg-gray-50 dark:bg-gray-800 rounded-lg">{icon}</div>
      {trend === 'up' && <ArrowUpRight size={16} className="text-green-500" />}
      {trend === 'down' && <ArrowDownRight size={16} className="text-red-500" />}
    </div>
    {loading ? (
      <div className="h-8 w-24 bg-gray-100 dark:bg-gray-800 rounded animate-pulse mb-1"></div>
    ) : (
      <h3 className="text-2xl font-bold text-gray-900 dark:text-white mb-1">{value}</h3>
    )}
    <p className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{title}</p>
    <p className="text-xs text-gray-500 dark:text-gray-400">{subValue}</p>
  </div>
);

export default DashboardHome;
