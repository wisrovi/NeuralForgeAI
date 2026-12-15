import React from 'react';
import { APP_NAME } from '../constants';

const SplashScreen: React.FC = () => {
  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-gray-950 text-white overflow-hidden">
      {/* Background Gradient Mesh */}
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,_var(--tw-gradient-stops))] from-blue-900/20 via-gray-950 to-gray-950"></div>
      
      {/* Grid Lines */}
      <div 
        className="absolute inset-0 opacity-10" 
        style={{
          backgroundImage: `linear-gradient(#4f46e5 1px, transparent 1px), linear-gradient(90deg, #4f46e5 1px, transparent 1px)`,
          backgroundSize: '40px 40px'
        }}
      ></div>

      <div className="relative flex flex-col items-center animate-fade-in-up">
        {/* Animated Logo Container */}
        <div className="relative mb-8">
          <div className="absolute inset-0 bg-blue-500 blur-3xl opacity-30 rounded-full animate-pulse-slow"></div>
          
          <div className="relative w-32 h-32 flex items-center justify-center rounded-2xl overflow-hidden shadow-[0_0_25px_rgba(0,242,254,0.35)] border border-cyan-400/30 bg-slate-950">
            <img src="/media/icono-animado.gif" alt="NeuralForge AI" className="w-full h-full object-contain" />
          </div>
        </div>

        <h1 className="text-4xl md:text-6xl font-black tracking-tighter mb-2 bg-clip-text text-transparent bg-gradient-to-r from-blue-400 via-indigo-300 to-white">
          {APP_NAME}
        </h1>
        <div className="h-1 w-24 bg-gradient-to-r from-transparent via-blue-500 to-transparent mb-6"></div>
        
        {/* Explanation / Tagline */}
        <div className="flex flex-col items-center space-y-2 text-blue-200/80 font-mono text-xs tracking-widest uppercase">
          <div className="flex items-center gap-2">
            <span>Evolutionary</span>
            <span className="w-1 h-1 rounded-full bg-blue-500/50"></span>
            <span>Architecture</span>
            <span className="w-1 h-1 rounded-full bg-blue-500/50"></span>
            <span>Operations</span>
          </div>
        </div>

      </div>

      <div className="absolute bottom-10 flex gap-2">
        <div className="w-2 h-2 rounded-full bg-blue-500 animate-bounce delay-0"></div>
        <div className="w-2 h-2 rounded-full bg-blue-500 animate-bounce delay-150"></div>
        <div className="w-2 h-2 rounded-full bg-blue-500 animate-bounce delay-300"></div>
      </div>
    </div>
  );
};

export default SplashScreen;