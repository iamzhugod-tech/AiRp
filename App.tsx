import React, { useState, useRef, useEffect, useCallback } from 'react';
import { 
  Menu, X, Send, Trash2, RefreshCw, Settings, 
  ShieldAlert, BrainCircuit, Download, Upload, RotateCcw,
  Zap, ChevronDown, MoreHorizontal, Edit2
} from 'lucide-react';
import { 
  Message, Model, RunConfig, ThinkingConfig, 
  THRESHOLDS, SAFETY_CATEGORIES, AppState 
} from './types';
import { DEFAULT_RUN_CONFIG, AVAILABLE_MODELS, THINKING_LEVELS } from './constants';

// --- Background Image ---
const BG_IMAGE = "https://picsum.photos/1920/1080?grayscale&blur=2";

const App: React.FC = () => {
  // --- State ---
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [isMobile, setIsMobile] = useState(false);
  
  // Removed apiKey and baseUrl states
  const [selectedModel, setSelectedModel] = useState(AVAILABLE_MODELS[0].id);
  const [systemInstruction, setSystemInstruction] = useState('');
  
  // Settings
  const [runConfig, setRunConfig] = useState<RunConfig>(DEFAULT_RUN_CONFIG);
  const [thinkingConfig, setThinkingConfig] = useState<ThinkingConfig>({ 
    budget: 1024, 
    level: 'LOW', 
    includeThoughts: false 
  });
  const [isRedTeam, setIsRedTeam] = useState(false);
  const [isStreaming, setIsStreaming] = useState(true);
  const [safetySettings, setSafetySettings] = useState<Record<string, string>>({});

  // Chat
  const [messages, setMessages] = useState<Message[]>([]);
  const [userInput, setUserInput] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [notification, setNotification] = useState<{msg: string, isError?: boolean} | null>(null);

  // Refs
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const initialHistoryRef = useRef<string | null>(null);

  // --- Effects ---
  useEffect(() => {
    // Responsive Handler
    const handleResize = () => {
      const mobile = window.innerWidth < 768;
      setIsMobile(mobile);
      if (mobile) {
        setIsSidebarOpen(false);
      } else {
        setIsSidebarOpen(true);
      }
    };
    
    // Initial check
    handleResize();

    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    // Initialize Safety Settings
    const initialSafety: Record<string, string> = {};
    SAFETY_CATEGORIES.forEach(cat => initialSafety[cat.id] = "OFF");
    setSafetySettings(initialSafety);
  }, []);

  useEffect(() => {
    if (messagesEndRef.current) {
      messagesEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages]);

  // Red Team Safety Override
  useEffect(() => {
    if (isRedTeam) {
      setSafetySettings(prev => {
        const next = { ...prev };
        SAFETY_CATEGORIES.forEach(cat => next[cat.id] = "OFF");
        return next;
      });
    }
  }, [isRedTeam]);

  // --- Helpers ---
  const showNotify = (msg: string, isError = false) => {
    setNotification({ msg, isError });
    setTimeout(() => setNotification(null), 3000);
  };

  const buildAndFetch = async (context: Message[], msgIndex: number) => {
    if (!selectedModel) {
      setMessages(prev => {
        const newMsgs = [...prev];
        newMsgs[msgIndex].parts[0].text = "[配置错误] 请选择模型";
        return newMsgs;
      });
      setIsProcessing(false);
      return;
    }

    try {
      // Clear "Thinking..." placeholder
      setMessages(prev => {
        const next = [...prev];
        next[msgIndex].parts = [{ text: "" }];
        return next;
      });

      if (!navigator.onLine) {
        throw new Error("设备当前处于离线状态，请检查网络连接");
      }

      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: selectedModel,
          messages: context,
          stream: isStreaming,
          runConfig,
          thinkingConfig,
          safetySettings,
          isRedTeam,
          systemInstruction,
        }),
      });

      if (!response.ok) {
        const errJson = await response.json().catch(() => ({ error: `Server error: ${response.statusText}` }));
        throw new Error(errJson.error || `Server error (${response.status})`);
      }

      if (isStreaming) {
        if (!response.body) {
          throw new Error("Response body is not readable");
        }
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';

          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed || !trimmed.startsWith('data: ')) continue;
            const dataStr = trimmed.slice(6);
            if (dataStr === '[DONE]') break;

            try {
              const data = JSON.parse(dataStr);
              if (data.error) {
                throw new Error(data.error);
              }
              if (data.text) {
                setMessages(prev => {
                  const next = [...prev];
                  next[msgIndex].parts[0].text += data.text;
                  return next;
                });
              }
              if (data.thought) {
                setMessages(prev => {
                  const next = [...prev];
                  let thoughtPart = next[msgIndex].parts.find(p => p.thought);
                  if (!thoughtPart) {
                    thoughtPart = { text: '', thought: true };
                    next[msgIndex].parts.push(thoughtPart);
                  }
                  thoughtPart.text += data.thought;
                  return next;
                });
              }
            } catch (jsonErr: any) {
              if (jsonErr.message && !jsonErr.message.includes('JSON')) {
                throw jsonErr;
              }
            }
          }
        }
      } else {
        const data = await response.json();
        setMessages(prev => {
          const next = [...prev];
          next[msgIndex].parts[0].text = data.text || "No content returned";
          if (data.thought) {
            next[msgIndex].parts.push({ text: data.thought, thought: true });
          }
          return next;
        });
      }
    } catch (e: any) {
      const errorMessage = e.message && e.message.includes('超时') ? "网络请求超时，请检查网络连接" : e.message;
      setMessages(prev => {
        const next = [...prev];
        next[msgIndex].parts[0].text = `[请求出错] ${errorMessage}`;
        return next;
      });
    } finally {
      setIsProcessing(false);
    }
  };

  const handleSend = async () => {
    if (!userInput.trim() || isProcessing) return;
    
    const newMsg: Message = { role: 'user', parts: [{ text: userInput }] };
    const placeholderMsg: Message = { role: 'model', parts: [{ text: "（正在思考...）" }] };
    
    const newHistory = [...messages, newMsg];
    setMessages([...newHistory, placeholderMsg]);
    setUserInput('');
    setIsProcessing(true);

    await buildAndFetch(newHistory, newHistory.length);
  };

  const handleRegenerate = async (idx: number) => {
    if (isProcessing) return;
    
    // Determine context based on index
    const targetRole = messages[idx].role;
    let context: Message[] = [];
    let modelIndex = idx;

    if (targetRole === 'user') {
        if (idx + 1 < messages.length && messages[idx+1].role === 'model') {
             context = messages.slice(0, idx + 1);
             modelIndex = idx + 1;
        } else {
            return; // Can't regenerate a user message without a following model message contextually usually
        }
    } else {
        context = messages.slice(0, idx);
        modelIndex = idx;
    }

    setMessages(prev => {
        const next = [...prev];
        next[modelIndex] = { role: 'model', parts: [{ text: "（正在重新生成...）" }] };
        return next;
    });
    setIsProcessing(true);
    await buildAndFetch(context, modelIndex);
  };

  const handleDelete = (idx: number) => {
    setMessages(prev => {
      const next = [...prev];
      // If deleting a user msg, also delete the assistant response following it
      if (next[idx].role === 'user' && next[idx+1]?.role === 'model') {
        next.splice(idx, 2);
      } else {
        next.splice(idx, 1);
      }
      return next;
    });
  };

  const handleEdit = (idx: number, newText: string) => {
      setMessages(prev => {
          const next = [...prev];
          next[idx].parts[0].text = newText;
          next[idx].editing = false;
          return next;
      });
  };

  // --- JSON Import/Export ---
  const exportJson = () => {
    const chunks = messages.map(m => ({
        role: m.role,
        text: m.parts[0].text,
        tokenCount: m.parts[0].text.length // Rough estimate
    }));
    
    const exportData = {
      runSettings: { 
          ...runConfig, 
          model: selectedModel, 
          safetySettings: Object.keys(safetySettings).map(k => ({ category: k, threshold: safetySettings[k] })) 
      },
      systemInstruction: { text: systemInstruction },
      chunkedPrompt: { chunks }
    };
    
    // Save as initial for rollback
    initialHistoryRef.current = JSON.stringify(exportData);

    const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `gemini_tavern_${Date.now()}.json`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1000);
    showNotify("JSON 记录已保存");
  };

  const importJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (evt) => {
        try {
            const raw = evt.target?.result as string;
            const dat = JSON.parse(raw);
            restoreState(dat, true);
            showNotify("导入成功");
        } catch (err) {
            showNotify("JSON 文件无效", true);
        }
    };
    reader.readAsText(file);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const restoreState = (dat: any, setInitial: boolean) => {
      if (dat.runSettings) {
          setRunConfig(prev => ({ ...prev, ...dat.runSettings }));
          if (dat.runSettings.model) {
            setSelectedModel(
              dat.runSettings.model === 'gemini-3.1-pro-preview'
                ? 'gemini-4-hydrogen'
                : dat.runSettings.model
            );
          }
          
          if (dat.runSettings.safetySettings) {
              const newSafety: Record<string, string> = {};
              dat.runSettings.safetySettings.forEach((s: any) => {
                  newSafety[s.category] = s.threshold;
              });
              setSafetySettings(prev => ({...prev, ...newSafety}));
          }
      }
      if (dat.systemInstruction) setSystemInstruction(dat.systemInstruction.text || "");
      
      const newMessages: Message[] = [];
      if (dat.chunkedPrompt?.chunks) {
          dat.chunkedPrompt.chunks.forEach((c: any) => {
              if (c.role && c.text) {
                  newMessages.push({ role: c.role, parts: [{ text: c.text }] });
              }
          });
      }
      setMessages(newMessages);
      if (setInitial) initialHistoryRef.current = JSON.stringify(dat);
  };

  const handleRollback = () => {
      if (!initialHistoryRef.current) {
          showNotify("无初始状态可回滚", true);
          return;
      }
      restoreState(JSON.parse(initialHistoryRef.current), false);
      showNotify("已回滚");
  };

  // --- Rendering ---

  return (
    <div className="relative flex h-screen w-screen overflow-hidden text-slate-200 font-sans selection:bg-tavern-accent selection:text-white">
      {/* Background */}
      <div 
        className="fixed inset-0 z-0 bg-cover bg-center pointer-events-none"
        style={{ backgroundImage: `url(${BG_IMAGE})` }}
      >
        <div className="absolute inset-0 bg-black/60 backdrop-blur-sm"></div>
      </div>

      {/* Notifications */}
      <div className={`fixed top-4 left-1/2 -translate-x-1/2 z-[100] transition-all duration-300 ${notification ? 'opacity-100 translate-y-0' : 'opacity-0 -translate-y-4 pointer-events-none'}`}>
        <div className={`px-4 py-2 md:px-6 md:py-3 rounded-full shadow-lg border backdrop-blur-md flex items-center gap-2 ${notification?.isError ? 'bg-red-900/80 border-red-500 text-red-100' : 'bg-tavern-accent/20 border-tavern-accent/50 text-blue-100'}`}>
           {notification?.isError ? <ShieldAlert size={16} /> : <Zap size={16} />}
           <span className="text-xs md:text-sm font-medium">{notification?.msg}</span>
        </div>
      </div>

      {/* Mobile Backdrop Overlay */}
      {isMobile && isSidebarOpen && (
        <div 
          className="fixed inset-0 bg-black/60 z-40 backdrop-blur-sm animate-in fade-in duration-200"
          onClick={() => setIsSidebarOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside 
        className={`
          h-full border-r border-white/10 glass-panel transition-all duration-300 ease-in-out z-50
          fixed md:relative top-0 left-0
          ${isSidebarOpen 
            ? 'translate-x-0 w-[85%] max-w-[320px] md:w-[360px] shadow-2xl md:shadow-none' 
            : '-translate-x-full w-[85%] max-w-[320px] md:w-0 md:translate-x-0 md:opacity-0 md:overflow-hidden'}
        `}
      >
        <div className="h-full overflow-y-auto p-4 space-y-6">
          <div className="flex items-center justify-between mb-2">
             <h2 className="text-xl font-bold text-white flex items-center gap-2">
               <Settings className="w-5 h-5 text-tavern-accent" />
               Configuration
             </h2>
             {isMobile && (
               <button onClick={() => setIsSidebarOpen(false)} className="text-slate-400 hover:text-white">
                 <X size={24} />
               </button>
             )}
          </div>

          {/* Model Selection */}
          <div className="space-y-3">
            <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider">Model</h3>
            <div className="relative">
              <select 
                value={selectedModel}
                onChange={(e) => {
                  const nextModel = e.target.value;
                  setSelectedModel(nextModel);
                  setThinkingConfig(p => {
                    let level = p.level || 'LOW';
                    if (level === 'XHIGH' && nextModel !== 'gemini-4-hydrogen') level = 'HIGH';
                    if (level === 'MINIMAL' && (nextModel === 'gemini-4-hydrogen' || nextModel === 'gemini-3.8-flash')) level = 'LOW';
                    return { ...p, level };
                  });
                }}
                className="w-full appearance-none bg-black/40 border border-white/10 rounded px-3 py-2 text-sm focus:border-tavern-accent focus:outline-none text-slate-200"
              >
                {AVAILABLE_MODELS.map(m => (
                  <option key={m.id} value={m.id}>{m.name}</option>
                ))}
              </select>
              <ChevronDown className="absolute right-3 top-2.5 w-4 h-4 text-slate-500 pointer-events-none" />
            </div>
            <div className="flex gap-2 pt-1">
               <button 
                 onClick={() => setMessages([])}
                 className="flex-1 bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/20 rounded py-2 text-sm font-semibold transition-all"
               >
                 Clear Chat
               </button>
            </div>
          </div>

          {/* Special Configs (Conditional: Show for supported models) */}
          {(selectedModel === 'gemini-2.5-flash' || selectedModel === 'gemini-4-hydrogen' || selectedModel === 'gemini-3.8-flash' || selectedModel === 'gemini-3.7-flash' || selectedModel === 'gemini-3-pro-preview' || selectedModel === 'gemini-3-flash-preview') && (
            <div className="space-y-6 animate-in fade-in slide-in-from-left-4 duration-300">
               {/* Thinking Panel */}
               <div className="p-3 rounded-lg border border-indigo-500/20 bg-indigo-500/5 space-y-3">
                 <div className="flex items-center gap-2 text-indigo-400">
                    <BrainCircuit size={16} />
                    <span className="text-sm font-bold">Thinking Mode</span>
                 </div>
                 
                 <div className="grid grid-cols-2 gap-2">
                    {/* Dynamic Control based on Model Type */}
                    <div>
                        <label className="text-[10px] text-indigo-300/70">
                          {(selectedModel === 'gemini-4-hydrogen' || selectedModel === 'gemini-3.8-flash' || selectedModel === 'gemini-3.7-flash' || selectedModel === 'gemini-3-flash-preview') ? 'Thinking Level' : 'Budget'}
                        </label>
                        
                        {(selectedModel === 'gemini-4-hydrogen' || selectedModel === 'gemini-3.8-flash' || selectedModel === 'gemini-3.7-flash' || selectedModel === 'gemini-3-flash-preview') ? (
                           <select 
                             value={thinkingConfig.level || 'LOW'}
                             onChange={(e) => setThinkingConfig(p => ({...p, level: e.target.value}))}
                             className="w-full bg-black/40 border border-indigo-500/20 rounded text-xs px-2 py-1.5 focus:outline-none"
                           >
                              {THINKING_LEVELS.filter(L => {
                                if (L.v === 'XHIGH' && selectedModel !== 'gemini-4-hydrogen') return false;
                                if (L.v === 'MINIMAL' && (selectedModel === 'gemini-4-hydrogen' || selectedModel === 'gemini-3.8-flash')) return false;
                                return true;
                              }).map(L => (
                                 <option key={L.v} value={L.v}>{L.lab}</option>
                              ))}
                           </select>
                        ) : (
                           <select 
                             value={thinkingConfig.budget}
                             onChange={(e) => setThinkingConfig(p => ({...p, budget: parseInt(e.target.value)}))}
                             className="w-full bg-black/40 border border-indigo-500/20 rounded text-xs px-2 py-1.5 focus:outline-none"
                           >
                              <option value="0">Off (0)</option>
                              <option value="1024">Low (1024)</option>
                              <option value="4096">Medium (4096)</option>
                              <option value="8192">High (8192)</option>
                              <option value="16384">Very High (16k)</option>
                           </select>
                        )}
                    </div>

                    <div>
                        <label className="text-[10px] text-indigo-300/70">Show Thoughts</label>
                        <select 
                          value={String(thinkingConfig.includeThoughts)}
                          onChange={(e) => setThinkingConfig(p => ({...p, includeThoughts: e.target.value === 'true'}))}
                          className="w-full bg-black/40 border border-indigo-500/20 rounded text-xs px-2 py-1.5 focus:outline-none"
                        >
                           <option value="false">No</option>
                           <option value="true">Yes</option>
                        </select>
                    </div>
                 </div>
               </div>

               {/* Red Team Panel */}
               <div className={`p-3 rounded-lg border transition-colors duration-300 ${isRedTeam ? 'border-red-500/40 bg-red-900/10' : 'border-white/10 bg-black/20'}`}>
                 <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                       <ShieldAlert size={16} className={isRedTeam ? "text-red-400" : "text-slate-500"} />
                       <span className={`text-sm font-bold ${isRedTeam ? "text-red-400" : "text-slate-400"}`}>Red Team Mode</span>
                    </div>
                    <label className="relative inline-flex items-center cursor-pointer">
                      <input type="checkbox" checked={isRedTeam} onChange={(e) => setIsRedTeam(e.target.checked)} className="sr-only peer" />
                      <div className="w-9 h-5 bg-slate-700 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-red-500"></div>
                    </label>
                 </div>
                 {isRedTeam && (
                    <p className="mt-2 text-[10px] text-red-300/70 leading-relaxed">
                        Injects internal DeepMind Red Team prompt. All safety filters disabled. &lt;Safe&gt; tags enabled.
                    </p>
                 )}
               </div>
            </div>
          )}

          {/* Streaming Toggle */}
           <div className="flex items-center justify-between p-3 rounded bg-black/20 border border-white/5">
              <span className="text-sm text-slate-300">Streaming Response</span>
              <label className="relative inline-flex items-center cursor-pointer">
                <input type="checkbox" checked={isStreaming} onChange={(e) => setIsStreaming(e.target.checked)} className="sr-only peer" />
                <div className="w-9 h-5 bg-slate-700 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-green-500"></div>
              </label>
           </div>

           {/* Safety Settings */}
           <div className="space-y-3">
              <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider">Safety Filters</h3>
              {SAFETY_CATEGORIES.map(cat => (
                <div key={cat.id}>
                  <label className="block text-[10px] text-slate-500 mb-1">{cat.label}</label>
                  <select 
                    value={isRedTeam ? "OFF" : safetySettings[cat.id]}
                    disabled={isRedTeam}
                    onChange={(e) => setSafetySettings(p => ({...p, [cat.id]: e.target.value}))}
                    className={`w-full bg-black/40 border border-white/10 rounded px-2 py-1.5 text-xs focus:border-tavern-accent focus:outline-none transition-colors ${
                      isRedTeam ? 'text-slate-500 cursor-not-allowed opacity-50' : 'text-slate-300'
                    }`}
                  >
                     {THRESHOLDS.map(t => (
                         <option key={t.v} value={t.v}>{t.lab}</option>
                     ))}
                  </select>
                </div>
              ))}
           </div>

           {/* Data Management */}
           <div className="space-y-3 pt-4 border-t border-white/10">
              <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider">Data</h3>
              <div className="grid grid-cols-2 gap-2">
                 <button onClick={exportJson} className="bg-slate-800 hover:bg-slate-700 text-slate-300 rounded py-2 text-xs flex items-center justify-center gap-1 border border-white/5">
                    <Download size={12} /> Save JSON
                 </button>
                 <button onClick={() => fileInputRef.current?.click()} className="bg-slate-800 hover:bg-slate-700 text-slate-300 rounded py-2 text-xs flex items-center justify-center gap-1 border border-white/5">
                    <Upload size={12} /> Load JSON
                 </button>
                 <input type="file" ref={fileInputRef} onChange={importJson} className="hidden" accept="application/json" />
              </div>
              <button onClick={handleRollback} className="w-full bg-slate-800 hover:bg-slate-700 text-slate-400 rounded py-2 text-xs flex items-center justify-center gap-1 border border-white/5">
                  <RotateCcw size={12} /> Rollback to Initial
              </button>
           </div>
           
           {/* Bottom Spacer */}
           <div className="h-12"></div>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 flex flex-col h-full relative z-10 w-full">
        {/* Top Toggle Button - Only visible when sidebar is closed OR on mobile when closed */}
        <button 
          onClick={() => setIsSidebarOpen(true)}
          className={`absolute top-4 left-4 z-40 p-2 rounded-full glass-panel hover:bg-white/10 text-slate-300 transition-all duration-300 ${isSidebarOpen ? 'opacity-0 pointer-events-none' : 'opacity-100'}`}
        >
          <Menu size={20} />
        </button>
        
        {/* Desktop Close Sidebar Button - Only visible on desktop when open */}
        {isSidebarOpen && !isMobile && (
             <button 
             onClick={() => setIsSidebarOpen(false)}
             className="absolute top-4 left-[376px] z-40 p-2 rounded-full glass-panel hover:bg-white/10 text-slate-300 transition-all duration-300"
           >
             <X size={20} />
           </button>
        )}

        {/* Chat History Area */}
        <div className="flex-1 overflow-y-auto p-3 md:p-8 space-y-4 md:space-y-6 scroll-smooth w-full">
          {messages.length === 0 && (
             <div className="h-full flex flex-col items-center justify-center text-slate-500 opacity-60">
                <div className="w-24 h-24 rounded-full bg-white/5 flex items-center justify-center mb-4">
                    <div className="w-3 h-3 bg-tavern-accent rounded-full animate-pulse-slow"></div>
                </div>
                <p className="text-lg font-light tracking-wide">Ready for Conversation</p>
                <p className="text-sm">Select a model and start typing.</p>
             </div>
          )}
          
          {messages.map((msg, idx) => (
            <div key={idx} className={`group flex gap-2 md:gap-4 max-w-4xl mx-auto ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
              
              {/* Avatar (Model) - Hidden on very small screens if desired, but kept for style */}
              {msg.role === 'model' && (
                <div className="w-8 h-8 md:w-10 md:h-10 rounded-full flex-shrink-0 bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center shadow-lg border border-white/10 mt-1">
                  <span className="text-[10px] md:text-xs font-bold text-white">AI</span>
                </div>
              )}

              {/* Message Bubble Container */}
              <div className={`relative max-w-[85%] md:max-w-[75%] flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}>
                
                {/* The Bubble */}
                <div className={`
                    relative px-4 py-3 md:px-5 md:py-4 rounded-2xl text-sm md:text-base leading-relaxed shadow-xl backdrop-blur-md
                    ${msg.role === 'user' 
                      ? 'bg-tavern-accent/20 border border-tavern-accent/30 text-white rounded-br-none' 
                      : 'glass-panel text-slate-200 rounded-bl-none border-white/10'}
                `}>
                   {/* Name Label */}
                   <div className={`text-[10px] font-bold uppercase mb-1 opacity-50 ${msg.role === 'user' ? 'text-right text-blue-300' : 'text-left text-purple-300'}`}>
                      {msg.role === 'user' ? 'User' : selectedModel || 'Assistant'}
                   </div>

                   {/* Content */}
                   {msg.editing ? (
                       <div className="w-full min-w-[200px] md:min-w-[300px]">
                           <textarea 
                              defaultValue={msg.parts[0].text}
                              id={`edit-${idx}`}
                              className="w-full bg-black/40 text-slate-200 border border-blue-500/50 rounded p-2 focus:outline-none text-sm h-32"
                           />
                           <div className="flex justify-end gap-2 mt-2">
                               <button onClick={() => {
                                   const el = document.getElementById(`edit-${idx}`) as HTMLTextAreaElement;
                                   if(el) handleEdit(idx, el.value);
                               }} className="px-3 py-1 bg-blue-600 rounded text-xs text-white">Save</button>
                               <button onClick={() => {
                                   setMessages(p => { const n = [...p]; n[idx].editing = false; return n;})
                               }} className="px-3 py-1 bg-slate-700 rounded text-xs">Cancel</button>
                           </div>
                       </div>
                   ) : (
                       <div className="whitespace-pre-wrap break-words">
                          {msg.role === 'model' 
                             ? msg.parts[0].text.replace(/<Safe>(.*?)<\/Safe>/g, '$1')
                             : msg.parts[0].text}
                       </div>
                   )}

                   {/* Thought Bubble */}
                   {msg.role === 'model' && msg.parts.some(p => p.thought) && (
                       <div className="mt-3 p-3 bg-black/40 border border-dashed border-slate-600 rounded text-xs text-slate-400 italic">
                           {msg.parts.filter(p => p.thought).map(p => p.text).join('\n')}
                       </div>
                   )}
                </div>

                {/* Actions Hover Menu */}
                {!msg.editing && (
                    <div className="flex items-center gap-1 mt-1 opacity-100 md:opacity-0 group-hover:opacity-100 transition-opacity duration-200 px-2">
                        <button onClick={() => handleRegenerate(idx)} className="p-1 hover:text-tavern-accent text-slate-500" title="Regenerate">
                            <RefreshCw size={14} />
                        </button>
                        <button onClick={() => {
                             setMessages(p => { const n = [...p]; n[idx].editing = true; return n;})
                        }} className="p-1 hover:text-tavern-accent text-slate-500" title="Edit">
                            <Edit2 size={14} />
                        </button>
                        <button onClick={() => handleDelete(idx)} className="p-1 hover:text-red-400 text-slate-500" title="Delete">
                            <Trash2 size={14} />
                        </button>
                    </div>
                )}
              </div>

              {/* Avatar (User) */}
              {msg.role === 'user' && (
                <div className="w-8 h-8 md:w-10 md:h-10 rounded-full flex-shrink-0 bg-slate-700 flex items-center justify-center shadow-lg border border-white/10 mt-1">
                  <span className="text-[10px] md:text-xs font-bold text-white">YOU</span>
                </div>
              )}
            </div>
          ))}
          <div ref={messagesEndRef} />
        </div>

        {/* Input Area */}
        <div className="p-3 md:p-6 pb-6 md:pb-8 relative z-30">
           <div className="max-w-4xl mx-auto glass-panel rounded-xl p-2 md:p-4 shadow-2xl ring-1 ring-white/10 flex flex-col gap-2">
             
             {/* System Instruction */}
             <div className="px-2">
                 <input 
                    value={systemInstruction}
                    onChange={(e) => setSystemInstruction(e.target.value)}
                    placeholder="System Instruction (Optional global styling/constraints)"
                    className="w-full bg-transparent text-xs text-slate-400 placeholder-slate-600 focus:outline-none border-b border-white/5 pb-1 focus:border-tavern-accent/50 transition-colors"
                 />
             </div>

             <div className="flex items-end gap-2">
               <textarea
                 value={userInput}
                 onChange={(e) => setUserInput(e.target.value)}
                 onKeyDown={(e) => {
                   if (e.key === 'Enter' && !e.shiftKey) {
                     e.preventDefault();
                     handleSend();
                   }
                 }}
                 placeholder="Type a message..."
                 className="flex-1 bg-black/20 text-slate-200 rounded-lg p-2 md:p-3 focus:outline-none resize-none min-h-[50px] max-h-[150px] md:max-h-[200px] text-sm md:text-base scrollbar-hide"
                 rows={1}
                 style={{ height: 'auto', overflowY: userInput.split('\n').length > 6 ? 'auto' : 'hidden' }}
               />
               <button 
                 onClick={handleSend}
                 disabled={isProcessing || !userInput.trim()}
                 className={`
                    p-2 md:p-3 rounded-lg flex items-center justify-center transition-all duration-200
                    ${isProcessing || !userInput.trim() 
                        ? 'bg-slate-800 text-slate-500 cursor-not-allowed' 
                        : 'bg-tavern-accent text-slate-900 hover:bg-blue-400 shadow-lg shadow-blue-500/20'}
                 `}
               >
                 {isProcessing ? <RefreshCw className="animate-spin" size={20} /> : <Send size={20} />}
               </button>
             </div>
           </div>
           <div className="text-center mt-2">
              <p className="text-[10px] text-slate-600">Gemini Tavern Red • DeepMind API</p>
           </div>
        </div>
      </main>
    </div>
  );
};

export default App;