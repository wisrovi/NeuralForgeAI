import path from 'path';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
    const env = loadEnv(mode, '.', '');
    const defaultControlProxy = process.env.CONTROL_HOST
      ? `http://${process.env.CONTROL_HOST}:23442`
      : 'http://neuralforge-api-svc:8000';
    const controlProxyTarget =
      process.env.VITE_CONTROL_PROXY_TARGET || env.VITE_CONTROL_PROXY_TARGET || defaultControlProxy;
    const mlflowProxyTarget =
      process.env.VITE_MLFLOW_TRACKING_URI ||
      env.VITE_MLFLOW_TRACKING_URI ||
      (process.env.CONTROL_HOST ? `http://${process.env.CONTROL_HOST}:23435` : 'http://192.168.10.252:23435');

    return {
      server: {
        port: 3000,
        host: '0.0.0.0',
        allowedHosts: true,
        proxy: {
          '/mlflow-proxy': {
            target: mlflowProxyTarget,
            changeOrigin: true,
            rewrite: (p) => p.replace(/^\/mlflow-proxy/, '')
          },
          '/control-proxy': {
            target: controlProxyTarget,
            changeOrigin: true,
            rewrite: (p) => p.replace(/^\/control-proxy/, '')
          }
        }
      },
      preview: {
        port: 4173,
        host: '0.0.0.0',
        allowedHosts: true,
        headers: {
          'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0',
          'Pragma': 'no-cache',
          'Expires': '0'
        },
        proxy: {
          '/mlflow-proxy': {
            target: mlflowProxyTarget,
            changeOrigin: true,
            rewrite: (p) => p.replace(/^\/mlflow-proxy/, '')
          },
          '/control-proxy': {
            target: controlProxyTarget,
            changeOrigin: true,
            rewrite: (p) => p.replace(/^\/control-proxy/, '')
          }
        }
      },
      plugins: [react()],
      define: {
        'process.env.API_KEY': JSON.stringify(env.GEMINI_API_KEY),
        'process.env.GEMINI_API_KEY': JSON.stringify(env.GEMINI_API_KEY)
      },
      resolve: {
        alias: {
          '@': path.resolve(__dirname, '.'),
        }
      }
    };
});
