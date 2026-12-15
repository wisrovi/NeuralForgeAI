import React from 'react';
import { 
  Activity, 
  Users, 
  Settings, 
  Database,
  Cpu, 
  Server, 
  GitBranch, 
  Layers,
  Brain,
  HardDrive,
  LayoutDashboard,
  BookOpen,
  FolderOpen,
  Rocket, 
  Info,
  Library
} from 'lucide-react';
import { Microservice, UserProfile, ProjectDefinition } from './types';

export const APP_NAME = "NeuralForge AI";

// Helper for safe environment variable access
const getEnv = (key: string, fallback: string) => {
  try {
    // Defensive check to avoid "Cannot read properties of undefined" runtime errors
    // @ts-ignore
    if (typeof import.meta !== 'undefined' && import.meta.env) {
      // @ts-ignore
      return import.meta.env[key] || fallback;
    }
    return fallback;
  } catch (e) {
    console.warn(`Environment variable access failed for ${key}, using fallback.`);
    return fallback;
  }
};

const defaultClusterHost = '192.168.10.252';
const rawHost = typeof window !== 'undefined' ? window.location.hostname : defaultClusterHost;
const currentHost = (rawHost === 'localhost' || rawHost === '127.0.0.1') ? defaultClusterHost : rawHost;
export const API_HOST = getEnv('VITE_API_HOST', currentHost);
export const CONTROL_HOST = getEnv('VITE_CONTROL_HOST', currentHost);

const isBrowser = typeof window !== 'undefined';
export const API_BASE = isBrowser ? '/control-proxy' : getEnv('VITE_API_URL', `http://${API_HOST}:23442`);
export const UPLOAD_API_BASE = isBrowser ? '/control-proxy' : getEnv('VITE_API_URL', `http://${API_HOST}:23442`);

// === API CONFIGURATION ===

export const UPLOAD_API_CONFIG = {
  url: `${UPLOAD_API_BASE}/train`,
  method: 'POST'
};

// Persistence API Configuration
export const PERSISTENCE_API_CONFIG = {
  users: {
    url: `${API_BASE}/users`,
    method: 'GET'
  },
  projects: {
    url: `${API_BASE}/projects`,
    method: 'GET'
  },
  services: {
    url: `${API_BASE}/services`,
    method: 'GET'
  },
  appConfig: {
    url: `${API_BASE}/config`,
    method: 'GET'
  },
  saveUsers: {
    url: `${API_BASE}/users`,
    method: 'POST'
  },
  saveProjects: {
    url: `${API_BASE}/projects`,
    method: 'POST'
  },
  saveServices: {
    url: `${API_BASE}/services`,
    method: 'POST'
  },
  saveAppConfig: {
    url: `${API_BASE}/config`,
    method: 'POST'
  }
};
// Admin API Configuration
export const ADMIN_API_CONFIG = {
  broadcastPull: {
    url: `${API_BASE}/admin/broadcast-pull`,
    method: 'POST'
  }
};

// Dashboard API Configuration
export const DASHBOARD_API_CONFIG = {
  activeWorkers: {
    url: `${API_BASE}/workers`,
    method: 'GET'
  },
  gpuUtil: {
    url: `${API_BASE}/health`,
    method: 'GET'
  },
  queueDepth: {
    url: `${API_BASE}/tasks`,
    method: 'GET'
  },
  storageUsed: {
    url: `${API_BASE}/health`,
    method: 'GET'
  },
  activeJobs: {
    url: `${API_BASE}/tasks`,
    method: 'GET'
  },
  redisMemory: {
    url: `${API_BASE}/health`,
    method: 'GET'
  },
  minioBandwidth: {
    url: `${API_BASE}/health`,
    method: 'GET'
  },
  estCompletion: {
    url: `${API_BASE}/tasks`,
    method: 'GET'
  }
};

// === DEFAULT DATA ===

export const DEFAULT_USERS: UserProfile[] = [
  { id: 'u1', name: 'Wisrovi Rodriguez', email: 'wisrovi@neuroforge.ai', role: 'admin' },
  { id: 'u2', name: 'Guest Researcher', email: 'guest@neuroforge.ai', role: 'dev' },
];

export const DEFAULT_PROJECTS: ProjectDefinition[] = [
  { id: 'p1', name: 'wTicketFlow', description: 'The modern, secure and efficient solution for backend-free ticket management.', createdAt: '2025-11-01' },
  { id: 'p2', name: 'NeuralForgeAI', description: 'The Next Generation of AI Training Orchestration', createdAt: '2025-12-15' },
  { id: 'p3', name: 'wAgents', description: 'Fully equipped work environment for AI development', createdAt: '2025-11-15' },
  { id: 'p4', name: 'NexusFlow', description: 'Organizational Diagnostic System', createdAt: '2025-12-01' },
];

export const MLFLOW_TRACKING_URI = getEnv('VITE_MLFLOW_TRACKING_URI', `http://${CONTROL_HOST}:23435`);
export const REDIS_TRACKING_URL = getEnv('VITE_REDIS_TRACKING_URL', `http://${CONTROL_HOST}:23438`);
export const OPTUNA_DASHBOARD_URL = getEnv('VITE_OPTUNA_DASHBOARD_URL', `http://${CONTROL_HOST}:23443`);
export const FLOWER_MONITOR_URL = getEnv('VITE_FLOWER_MONITOR_URL', `http://${CONTROL_HOST}:23441/`);
export const FILEBROWSER_URL = getEnv('VITE_FILEBROWSER_URL', `http://${CONTROL_HOST}:23448/`);

export const DEFAULT_MICROSERVICES: Microservice[] = [
  {
    id: 'dashboard',
    name: 'Dashboard',
    description: 'Cluster overview and telemetry',
    url: 'internal:dashboard',
    icon: <LayoutDashboard size={20} />,
  },
  {
    id: 'launch-training', 
    name: 'Launch Training',
    description: 'Deploy new experiments to the cluster',
    url: 'internal:launch',
    icon: <Rocket size={20} />,
  },
  {
    id: 'projects',
    name: 'Project Registry',
    description: 'Manage experiment namespaces',
    url: 'internal:projects',
    icon: <Library size={20} />,
    minRole: 'admin'
  },
  {
    id: 'api-docs',
    name: 'API Reference',
    description: 'REST API documentation for orchestration',
    url: 'internal:docs',
    icon: <BookOpen size={20} />,
    minRole: 'admin'
  },
  {
    id: 'training-monitor',
    name: 'Training Monitor',
    description: 'Real-time Celery worker & Flower execution monitor',
    url: FLOWER_MONITOR_URL,
    icon: <Activity size={20} />,
    minRole: 'admin'
  },
  {
    id: 'mlflow',
    name: 'MLflow Tracking',
    description: 'Experiment logging, metrics, and artifact storage',
    url: MLFLOW_TRACKING_URI,
    icon: <GitBranch size={20} />,
  },
  {
    id: 'redis',
    name: 'Redis Queue',
    description: 'Job orchestration and task scheduling status',
    url: REDIS_TRACKING_URL,
    icon: <Layers size={20} />,
  },
  {
    id: 'optuna',
    name: 'Optuna Dashboard',
    description: 'Hyperparameter optimization and study insights',
    url: OPTUNA_DASHBOARD_URL,
    icon: <Database size={20} />,
  },  
  {
    id: 'users',
    name: 'Team Access',
    description: 'User Registry and Role Management',
    url: 'internal:users',
    icon: <Users size={20} />,
    minRole: 'admin'
  },
  {
    id: 'about',
    name: 'About',
    description: 'Developer profile and system info',
    url: 'internal:about',
    icon: <Info size={20} />,
  },
  {
    id: 'settings',
    name: 'Settings',
    description: 'Global API keys, Ray Tune, and env variables',
    url: 'internal:settings', 
    icon: <Settings size={20} />,
  },
];

export const DEVELOPER_PROFILE = {
  name: "William Rodríguez",
  title: "AI Leader & Solutions Architect",
  bio: "As an AI Leader & Solutions Architect at eCaptureDtech, my mission is to bridge the gap between complex AI research and scalable industrial applications. Creator of NeuralForgeAI, an advanced system for distributed YOLO training and hyperparameter evolution.",
  location: "Badajoz, Extremadura, Spain",
  linkedin: "https://www.linkedin.com/in/wisrovi-rodriguez/",
  linkedinSearch: "https://www.linkedin.com/in/wisrovi-rodriguez/",
  avatarUrl: "https://media.licdn.com/dms/image/v2/D4E03AQFvEdF-sFaNAg/profile-displayphoto-shrink_800_800/profile-displayphoto-shrink_800_800/0/1713247892716?e=1783555200&v=beta&t=eK6Uy-wvnIXeWKyBiBtYzpGXjzrDvgB_cQ-dDTwgAsA" 
};

export const PRESENTATION_SLIDES = [
  {
    title: "Welcome to NeuralForge AI",
    subtitle: "Enterprise Distributed Vision Training Platform",
    content: "NeuralForge AI is a centralized command center engineered to orchestrate YOLO object detection, segmentation, and classification across distributed Kubernetes GPU clusters—bridging raw compute power with automated R&D intelligence.",
    icon: "logo"
  },
  {
    title: "Decoupled Microservices Architecture",
    subtitle: "Centralized Brain, Distributed GPU Muscle",
    content: "A Kubernetes-native Hub-and-Spoke architecture separating the NeuralForge AI control plane from ephemeral GPU worker pods. Every pipeline stage is validated under WPipe QA standards with deterministic state tracking.",
    icon: "architecture"
  },
  {
    title: "100% Air-Gapped Security",
    subtitle: "Zero-Internet NetworkPolicy Sovereignty",
    content: "Every NeuralForge AI pod runs under strict Kubernetes NetworkPolicy egress isolation: zero outbound internet access, pre-cached base weights, and 100% on-premise data sovereignty for industrial and defense environments.",
    icon: "shield"
  },
  {
    title: "Offline Local VLM & Quantitative XAI",
    subtitle: "Interactive Eigen-CAM + Local Ollama Vision",
    content: "Inspect model focus in real time with an interactive Original-vs-Heatmap comparison slider, Deletion/Insertion AUC metrics, and an offline local Vision-Language Model (Ollama) that explains every heatmap without cloud APIs.",
    icon: "sparkles"
  },
  {
    title: "Automated Engineering Reports",
    subtitle: "Word, Rendered PDF, HTML & Next-Run YAML",
    content: "Every completed training automatically compiles an executive Word (.docx) & PDF report with VLM chart interpretations, 10 R&D evaluation appendices (adversarial, robustness, uncertainty, bootstrap, complexity), and a ready-to-run config_train.yaml.",
    icon: "filetext"
  },
  {
    title: "YOLO Multi-Task & Pre-Train Audit",
    subtitle: "Detection, Segmentation & Classification",
    content: "Native support for YOLOv8/YOLO26 architectures with automated pre-train data quality auditing (corrupt images, sub-64px resolution, and SHA-1 cross-split duplicate detection) before allocating GPU hours.",
    icon: "eye"
  },
  {
    title: "Optuna & Genetic Optimization",
    subtitle: "Evolutionary Hyperparameter Tuning",
    content: "NeuralForge AI doesn't just train; it evolves. Optuna pruning and evolutionary sweeps automatically discover optimal hyperparameters across concurrent GPU trials.",
    icon: "dna"
  },
  {
    title: "Data & Experiment Backbone",
    subtitle: "MinIO S3, MLflow & Redis Queues",
    content: "Built on a rock-solid foundation: MinIO object storage for datasets and artifacts, MLflow for full lifecycle experiment tracking and integrated PDF/XAI viewing, and Redis for resilient priority job queues.",
    icon: "database"
  },
  {
    title: "Cluster Control & Self-Healing",
    subtitle: "Auto-DiskPause & Eviction Recovery",
    content: "Dedicated Mission Control dashboard with live GPU/CPU telemetry, automatic DiskPressure protection, Kubernetes Pod eviction requeueing, and one-click Flame/Smoke diagnostics.",
    icon: "server"
  },
  {
    title: "API-First Design",
    subtitle: "Automate the Automation",
    content: "A comprehensive REST API allows for external triggering of training jobs, status polling, and integration with CI/CD pipelines for continuous model deployment.",
    icon: "code"
  },
  {
    title: "The Architect",
    subtitle: "Wisrovi Rodríguez",
    content: "Software Engineer & System Architect. Expert in Microservices, AI Infrastructure, and Full-Stack Development. Dedicated to building tools that empower the next wave of AI innovation.",
    isProfile: true
  }
];

export const MOCK_LOGS = [
  "[SYSTEM] Initializing Ray Cluster connection...",
  "[WORKER-01] GPU 0 allocated for Trial #4a2b9",
  "[REDIS] Queue depth: 14 jobs pending",
  "[MLFLOW] Experiment 'yolo-v8-base' created",
  "[WARN] Node-03 high memory usage (92%)",
  "[SYSTEM] Auto-scaling trigger: requesting 2 spot instances",
];