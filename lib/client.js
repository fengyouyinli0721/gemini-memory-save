window.__ModuleLoader__.load({
  id: 'dsh-gemini-memory',
  factory: (require) => {
    const React = require('react');
    const { useEffect, useState, useSyncExternalStore } = React;
    const e = React.createElement;

    const API = '/gemini-memory';
    const STYLE_ID = 'dsh-gemini-memory-css';
    const NONE_VAULT_ID = '__none__';

    const DEFAULT_CAT_LABELS = {
      identity: { label: '称呼与身份', shortLabel: '身份' },
      promise: { label: '约定与默契', shortLabel: '约定' },
      preference: { label: '喜好与雷区', shortLabel: '喜好' },
      emotion: { label: '情绪与近况', shortLabel: '情绪' },
      moment: { label: '共同经历与小梗', shortLabel: '经历' },
      life: { label: '生活日常', shortLabel: '日常' },
    };
    const CAT_ORDER = ['identity', 'promise', 'preference', 'emotion', 'moment', 'life'];

    const CSS = `
.gmm-btn{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 9px;border-radius:7px;border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.22));background:transparent;color:var(--dsw-alias-label-primary,inherit);font-size:12px;font-weight:500;cursor:pointer;transition:background .15s,border-color .15s;white-space:nowrap}
.gmm-btn:hover{background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.12))}
.gmm-btn.active{border-color:#8b5cf6;color:#8b5cf6;background:rgba(139,92,246,.1)}
.gmm-sidebar-btn{width:100%;justify-content:space-between;height:34px;padding:0 10px;border:none;border-radius:8px}
.gmm-dot{width:7px;height:7px;border-radius:50%;background:#a855f7;flex-shrink:0}
.gmm-dot.off{background:#6b7280}
.gmm-panel{position:fixed;top:52px;right:16px;width:470px;max-width:calc(100vw - 24px);max-height:calc(100vh - 68px);display:flex;flex-direction:column;border-radius:12px;border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.24));background:var(--dsw-specific-menu,var(--dsw-alias-bg-layer-1,#1b1d21));color:var(--dsw-alias-label-primary,#e5e7eb);box-shadow:0 16px 44px rgba(0,0,0,.38);z-index:1210;overflow:hidden;font-family:inherit;font-size:12.5px;line-height:1.45}
.gmm-hdr{display:flex;align-items:center;justify-content:space-between;padding:10px 14px;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.2));background:var(--dsw-alias-bg-layer-2,rgba(139,92,246,.07))}
.gmm-title{display:flex;align-items:center;gap:7px;font-weight:600;font-size:13.5px}
.gmm-kbd{font-size:10px;padding:1px 5px;border-radius:4px;border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.28));opacity:.65}
.gmm-x{width:26px;height:26px;border-radius:6px;border:none;background:transparent;color:inherit;cursor:pointer;font-size:16px;line-height:1;opacity:.72}
.gmm-x:hover{background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.14));opacity:1}
.gmm-lockbar{padding:8px 12px;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.18));background:rgba(139,92,246,.08);display:flex;flex-direction:column;gap:6px;font-size:11.5px}
.gmm-lockbar.locked{background:rgba(34,197,94,.08);border-bottom-color:rgba(34,197,94,.22)}
.gmm-lockbar.none{background:rgba(107,114,128,.1)}
.gmm-tabs{display:flex;gap:4px;padding:7px 10px;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.18))}
.gmm-tab{flex:1;padding:6px 6px;border-radius:7px;border:none;background:transparent;color:inherit;opacity:.72;font-size:11.5px;font-weight:500;cursor:pointer;transition:all .15s;white-space:nowrap}
.gmm-tab:hover{opacity:1;background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.1))}
.gmm-tab.on{opacity:1;background:rgba(139,92,246,.16);color:#a78bfa;font-weight:600}
.gmm-body{flex:1;overflow-y:auto;padding:12px 14px;display:flex;flex-direction:column;gap:10px}
.gmm-card{padding:10px 11px;border-radius:9px;border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.2));background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.06));display:flex;flex-direction:column;gap:7px}
.gmm-card-title{font-weight:600;font-size:12px;display:flex;align-items:center;justify-content:space-between;gap:6px}
.gmm-row{display:flex;align-items:center;gap:6px}
.gmm-col{display:flex;flex-direction:column;gap:4px}
.gmm-lbl{font-size:11.5px;opacity:.76}
.gmm-in,.gmm-sel,.gmm-ta{width:100%;box-sizing:border-box;padding:6px 9px;border-radius:7px;border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.26));background:var(--dsw-alias-bg-layer-1,rgba(0,0,0,.15));color:var(--dsw-alias-label-primary,inherit);font-size:12px;outline:none;font-family:inherit}
.gmm-in,.gmm-sel{height:30px;padding:0 9px}
.gmm-ta{min-height:56px;resize:vertical}
.gmm-in:focus,.gmm-sel:focus,.gmm-ta:focus{border-color:#8b5cf6}
.gmm-chk{display:flex;align-items:center;gap:6px;font-size:12px;cursor:pointer;user-select:none}
.gmm-chk input{margin:0;accent-color:#8b5cf6}
.gmm-chips{display:flex;flex-wrap:wrap;gap:5px}
.gmm-chip{padding:3px 8px;border-radius:999px;border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.24));background:transparent;color:inherit;font-size:11px;cursor:pointer;opacity:.78;transition:all .15s;display:inline-flex;align-items:center;gap:4px}
.gmm-chip:hover{opacity:1}
.gmm-chip.on{opacity:1;border-color:#8b5cf6;background:rgba(139,92,246,.16);color:#a78bfa;font-weight:600}
.gmm-act{height:30px;padding:0 11px;border-radius:8px;border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.26));background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.12));color:inherit;font-size:12px;font-weight:500;cursor:pointer;white-space:nowrap}
.gmm-act:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.22))}
.gmm-act.pri{border-color:#8b5cf6;background:#8b5cf6;color:#fff}
.gmm-act.pri:hover:not(:disabled){background:#7c3aed}
.gmm-act:disabled{opacity:.5;cursor:not-allowed}
.gmm-sm-btn{height:24px;padding:0 7px;border-radius:6px;border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.24));background:transparent;color:inherit;font-size:11px;cursor:pointer;white-space:nowrap}
.gmm-sm-btn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.16))}
.gmm-sm-btn.pri{border-color:rgba(139,92,246,.5);color:#a78bfa}
.gmm-sm-btn.danger:hover{border-color:#ef4444;color:#ef4444}
.gmm-badge{display:inline-flex;align-items:center;gap:4px;padding:1px 6px;border-radius:999px;font-size:10.5px;font-weight:600;background:rgba(128,128,128,.16)}
.gmm-badge.ok{background:rgba(34,197,94,.16);color:#22c55e}
.gmm-badge.gem{background:rgba(139,92,246,.18);color:#a78bfa}
.gmm-badge.warn{background:rgba(245,158,11,.18);color:#f59e0b}
.gmm-badge.err{background:rgba(239,68,68,.18);color:#ef4444}
.gmm-mem{padding:9px 10px;border-radius:9px;border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.18));background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.05));display:flex;flex-direction:column;gap:5px}
.gmm-mem.pinned{border-color:rgba(139,92,246,.45);background:rgba(139,92,246,.07)}
.gmm-mem-text{font-size:12.5px;line-height:1.5;word-break:break-word}
.gmm-muted{opacity:.66;font-size:11px}
.gmm-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px}
.gmm-grid2{display:grid;grid-template-columns:1fr 1fr;gap:6px}
.gmm-banner{padding:8px 10px;border-radius:8px;font-size:11.5px;border:1px solid transparent}
.gmm-banner.ok{background:rgba(34,197,94,.1);border-color:rgba(34,197,94,.32)}
.gmm-banner.err{background:rgba(239,68,68,.1);border-color:rgba(239,68,68,.34)}
.gmm-banner.warn{background:rgba(245,158,11,.12);border-color:rgba(245,158,11,.36)}
.gmm-hero-dock{box-sizing:border-box;width:100%;padding:0 var(--dsh-composer-side-clearance,16px);display:flex;justify-content:center}
.gmm-hero-card{box-sizing:border-box;width:100%;max-width:var(--dsh-composer-card-max-width,760px);padding:8px 12px;border-radius:12px;border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.22));background:var(--dsw-specific-input-major,var(--dsw-alias-bg-layer-2,rgba(139,92,246,.05)));box-shadow:0 2px 10px rgba(0,0,0,.08);display:flex;flex-direction:column;gap:7px;font-size:12px;color:var(--dsw-alias-label-primary,inherit)}
.gmm-hero-top{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.gmm-hero-pills{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.gmm-hero-pill{display:inline-flex;align-items:center;gap:5px;height:28px;padding:0 10px;border-radius:999px;border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.26));background:transparent;color:var(--dsw-alias-label-primary,inherit);font-size:12px;font-weight:500;cursor:pointer;transition:all .15s;white-space:nowrap}
.gmm-hero-pill:hover{background:var(--dsw-alias-bg-layer-2,rgba(139,92,246,.1));border-color:rgba(139,92,246,.45)}
.gmm-hero-pill.on{border-color:#8b5cf6;background:rgba(139,92,246,.16);color:#a78bfa;font-weight:600;box-shadow:0 0 0 1px rgba(139,92,246,.22)}
.gmm-hero-pill.none.on{border-color:#6b7280;background:rgba(107,114,128,.18);color:inherit}
.gmm-hero-cnt{font-size:10.5px;opacity:.68;font-weight:400}
.gmm-ret-wrap{display:flex;align-items:center;gap:6px;margin-top:2px}
.gmm-ret-bar{flex:1;height:4px;border-radius:999px;background:rgba(128,128,128,.2);overflow:hidden}
.gmm-ret-fill{height:100%;border-radius:999px;transition:width .25s ease}
.gmm-ret-fill.hi{background:#22c55e}
.gmm-ret-fill.mid{background:#f59e0b}
.gmm-ret-fill.lo{background:#ef4444}
.gmm-ret-fill.pin{background:#a855f7}
`;

    function installCss() {
      let el = document.getElementById(STYLE_ID);
      if (!el) {
        el = document.createElement('style');
        el.id = STYLE_ID;
        el.textContent = CSS;
        document.head.appendChild(el);
      }
      return () => {
        const cur = document.getElementById(STYLE_ID);
        if (cur) cur.remove();
      };
    }

    const store = {
      open: false,
      tab: 'memories',
      loaded: false,
      activeSessionId: '',
      viewVaultId: '',
      currentSessionBinding: null,
      bindingsBySession: {},
      state: {
        prefs: {
          enabled: true,
          autoInject: true,
          autoExtract: true,
          skipSubagents: true,
          excludeChatProxy: true,
          defaultVaultId: 'daily',
          sessionBindMode: 'auto-default',
          strictSessionLock: true,
          excludeProviders: ['gemini-at-chat'],
          includeProviders: [],
          modelPatterns: ['gemini', 'gpt'],
          maxPinnedInSystem: 8,
          maxRecallItems: 6,
          extractorMode: 'endpoint',
          extractorProvider: '',
          extractorModel: 'gemini-3.5-flash-lite',
          extractorBaseURLs: [],
          companionStyle: 'warm',
        },
        extractorSecret: { hasApiKey: false, apiKeyMasked: '' },
        vaults: [],
        sessionBindings: [],
        counts: { total: 0, archived: 0, pinned: 0, byCategory: {} },
        grandCounts: { total: 0, pinned: 0, vaultCount: 0 },
        stats: { recalledTurns: 0, extractedTurns: 0, skippedNonGeminiCount: 0, blockedCrossVaultSwitches: 0, lastRouteSeen: null },
      },
      memories: [],
      archivedMemories: [],
      activity: [],
      backups: [],
      sseConnected: false,
    };

    const listeners = new Set();
    let snapshot = { ...store };
    function emit() {
      snapshot = { ...store };
      for (const fn of listeners) {
        try { fn(); } catch { /* ignore */ }
      }
    }
    function patchStore(patch) {
      Object.assign(store, patch);
      emit();
    }
    function useStore() {
      return useSyncExternalStore(
        (cb) => {
          listeners.add(cb);
          return () => listeners.delete(cb);
        },
        () => snapshot
      );
    }

    async function apiFetch(path, opts = {}) {
      const res = await fetch(`${API}${path}`, {
        headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
        ...opts,
      });
      const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
      if (!res.ok && data.ok !== false) data.ok = false;
      return data;
    }

    async function refreshState(overrideVaultId = null) {
      try {
        const vid = overrideVaultId !== null ? overrideVaultId : store.viewVaultId;
        const params = new URLSearchParams();
        if (vid) params.set('vaultId', vid);
        if (store.activeSessionId) params.set('sessionId', store.activeSessionId);
        const qs = params.toString();
        const data = await apiFetch(`/state${qs ? `?${qs}` : ''}`);
        if (data?.ok) {
          const nextMap = { ...(store.bindingsBySession || {}) };
          if (Array.isArray(data.state?.sessionBindings)) {
            for (const b of data.state.sessionBindings) {
              if (b?.sessionId) nextMap[b.sessionId] = b;
            }
          }
          if (data.currentSessionBinding?.sessionId) {
            nextMap[data.currentSessionBinding.sessionId] = data.currentSessionBinding;
          }
          const nextViewVaultId = vid
            || (data.currentSessionBinding?.vaultId && data.currentSessionBinding.vaultId !== NONE_VAULT_ID
              ? data.currentSessionBinding.vaultId
              : data.viewVaultId || data.state?.activeVaultId || 'daily');
          patchStore({
            loaded: true,
            viewVaultId: nextViewVaultId,
            currentSessionBinding: data.currentSessionBinding || null,
            bindingsBySession: nextMap,
            state: data.state || store.state,
            memories: Array.isArray(data.memories) ? data.memories : store.memories,
            archivedMemories: Array.isArray(data.archivedMemories) ? data.archivedMemories : store.archivedMemories,
            activity: Array.isArray(data.activity) ? data.activity : store.activity,
            backups: Array.isArray(data.backups) ? data.backups : store.backups,
          });
          // 如果初次进入时实际显示库切换成了当前会话锁定的库，再拉一次该库条目
          if (!vid && nextViewVaultId !== data.viewVaultId) {
            const [mRes, aRes] = await Promise.all([
              apiFetch(`/memories?vaultId=${encodeURIComponent(nextViewVaultId)}`),
              apiFetch(`/memories?vaultId=${encodeURIComponent(nextViewVaultId)}&archivedOnly=1`),
            ]);
            patchStore({
              ...(mRes?.ok && Array.isArray(mRes.items) ? { memories: mRes.items } : {}),
              ...(aRes?.ok && Array.isArray(aRes.items) ? { archivedMemories: aRes.items } : {}),
            });
          }
        }
      } catch { /* ignore */ }
    }

    async function selectViewVault(vaultId) {
      if (!vaultId) return;
      patchStore({ viewVaultId: vaultId });
      await refreshState(vaultId);
    }

    function setOpen(next) {
      patchStore({ open: Boolean(next) });
      if (next) refreshState();
    }

    function startSse() {
      let es = null;
      let timer = null;
      let closed = false;

      const connect = () => {
        if (closed) return;
        try {
          es = new EventSource(`${API}/events`);
          es.onopen = () => {
            patchStore({ sseConnected: true });
            refreshState();
          };
          es.addEventListener('state', (ev) => {
            try {
              const nextState = JSON.parse(ev.data);
              const nextMap = { ...(store.bindingsBySession || {}) };
              if (Array.isArray(nextState?.sessionBindings)) {
                for (const b of nextState.sessionBindings) {
                  if (b?.sessionId) nextMap[b.sessionId] = b;
                }
              }
              const nextBinding = store.activeSessionId
                ? (nextMap[store.activeSessionId] || store.currentSessionBinding)
                : null;
              patchStore({
                state: nextState,
                bindingsBySession: nextMap,
                currentSessionBinding: nextBinding,
                loaded: true,
              });
            } catch { /* ignore */ }
          });
          es.addEventListener('memories', (ev) => {
            try {
              const payload = JSON.parse(ev.data);
              if (Array.isArray(payload?.items) && (!payload.vaultId || payload.vaultId === store.viewVaultId)) {
                patchStore({ memories: payload.items });
              }
            } catch { /* ignore */ }
          });
          es.addEventListener('activity', (ev) => {
            try {
              const entry = JSON.parse(ev.data);
              patchStore({ activity: [entry, ...store.activity].slice(0, 60) });
            } catch { /* ignore */ }
          });
          es.onerror = () => {
            patchStore({ sseConnected: false });
            try { es.close(); } catch { /* ignore */ }
            if (!closed) timer = setTimeout(connect, 4000);
          };
        } catch {
          if (!closed) timer = setTimeout(connect, 5000);
        }
      };

      connect();
      return () => {
        closed = true;
        if (timer) clearTimeout(timer);
        try { es?.close(); } catch { /* ignore */ }
      };
    }

    function SparkIcon({ size = 14 }) {
      return e('svg', {
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 2,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      },
        e('path', { d: 'M12 3l2.2 5.8L20 11l-5.8 2.2L12 19l-2.2-5.8L4 11l5.8-2.2L12 3z' })
      );
    }

    function findVault(s, vaultId) {
      if (vaultId === NONE_VAULT_ID) {
        return { id: NONE_VAULT_ID, name: '纯净无记忆', icon: '🚫', kind: 'none', counts: { total: 0 } };
      }
      return (s.state?.vaults || []).find((v) => v.id === vaultId) || null;
    }

    async function bindSessionVault(sid, vaultId, lock = false) {
      if (!sid || !vaultId) return { ok: false, error: '缺少会话或记忆库标识' };
      const targetVault = findVault(store, vaultId);
      const optimistic = {
        sessionId: sid,
        vaultId,
        locked: Boolean(lock),
        vaultName: targetVault?.name || (vaultId === NONE_VAULT_ID ? '纯净无记忆' : vaultId),
        vaultIcon: targetVault?.icon || (vaultId === NONE_VAULT_ID ? '🚫' : '📁'),
        vaultKind: targetVault?.kind || 'custom',
      };
      patchStore({
        bindingsBySession: { ...(store.bindingsBySession || {}), [sid]: optimistic },
        ...(store.activeSessionId === sid ? { currentSessionBinding: optimistic } : {}),
        ...(vaultId !== NONE_VAULT_ID ? { viewVaultId: vaultId } : {}),
      });
      const res = await apiFetch('/sessions/bind', {
        method: 'POST',
        body: JSON.stringify({ sessionId: sid, vaultId, lock: Boolean(lock) }),
      });
      if (res?.ok && res.binding) {
        patchStore({
          bindingsBySession: { ...(store.bindingsBySession || {}), [sid]: res.binding },
          ...(store.activeSessionId === sid ? { currentSessionBinding: res.binding } : {}),
        });
        if (vaultId !== NONE_VAULT_ID) {
          refreshState(vaultId);
        } else {
          refreshState();
        }
      } else {
        refreshState();
      }
      return res;
    }

    /**
     * 新窗口 / 新会话记忆库选择条：
     * 直接渲染在新会话（session.blank === true）输入框正上方，
     * 发第一条消息前一键选择本次对话专属的独立记忆库，发消息后自动锁定并隐藏。
     */
    function NewSessionVaultDock(props) {
      const s = useStore();
      const sid = props?.activeSessionId || props?.session?.id || '';
      const isBlank = Boolean(props?.session?.blank);
      const [busyId, setBusyId] = useState('');
      const [errText, setErrText] = useState('');

      useEffect(() => {
        if (sid && store.activeSessionId !== sid) {
          patchStore({ activeSessionId: sid, viewVaultId: '' });
          refreshState('');
        }
      }, [sid]);

      const enabled = s.state?.prefs?.enabled !== false;
      if (!enabled || !isBlank || !sid || props?.session?.subagent) return null;

      const vaults = s.state?.vaults || [];
      const binding = (s.bindingsBySession && s.bindingsBySession[sid])
        || (s.activeSessionId === sid ? s.currentSessionBinding : null);

      // 选定具体记忆库后直接锁定生效：在空白新窗口显示极简锁定提示，不再提供切换按钮
      if (binding?.locked && binding.vaultId !== NONE_VAULT_ID) {
        const lockedVault = findVault(s, binding.vaultId);
        return e('div', { className: 'gmm-hero-dock' },
          e('div', { className: 'gmm-hero-card', style: { padding: '6px 12px' } },
            e('div', { className: 'gmm-hero-top' },
              e('div', { className: 'gmm-row', style: { flexWrap: 'wrap' } },
                e('span', { className: 'gmm-badge ok' }, `🔒 已锁定生效：${lockedVault?.icon || binding.vaultIcon || '📁'} ${lockedVault?.name || binding.vaultName}`),
                e('span', { className: 'gmm-muted' }, '本窗口已锁定该记忆库防污染，直接开始对话即可')
              ),
              e('button', {
                type: 'button',
                className: 'gmm-sm-btn',
                onClick: () => setOpen(true),
              }, '查看记忆')
            )
          )
        );
      }

      const isStrictManual = s.state?.prefs?.sessionBindMode === 'strict-manual';
      const defaultVaultId = s.state?.prefs?.defaultVaultId || 'daily';
      const selectedId = binding?.vaultId || (isStrictManual ? '' : defaultVaultId);
      const selectedVault = selectedId ? findVault(s, selectedId) : null;

      async function onPick(vaultId) {
        if (busyId) return;
        setBusyId(vaultId);
        setErrText('');
        try {
          const lockImmediately = vaultId !== NONE_VAULT_ID;
          const res = await bindSessionVault(sid, vaultId, lockImmediately);
          if (!res?.ok) setErrText(res?.error || '选择失败');
        } finally {
          setBusyId('');
        }
      }

      return e('div', { className: 'gmm-hero-dock' },
        e('div', { className: 'gmm-hero-card', role: 'region', 'aria-label': '新窗口记忆库选择' },
          e('div', { className: 'gmm-hero-top' },
            e('div', { className: 'gmm-row', style: { flexWrap: 'wrap' } },
              e('span', { style: { fontWeight: 600 } }, '🛡️ 新窗口记忆库'),
              binding?.vaultId === NONE_VAULT_ID
                ? e('span', { className: 'gmm-badge' }, '🚫 当前无记忆（未锁定，随时可切入下方任意记忆库）')
                : isStrictManual
                  ? e('span', { className: 'gmm-badge warn' }, '⚠ 未选择（点选任意记忆库后直接锁定生效）')
                  : e('span', { className: 'gmm-badge gem' },
                      `默认：${selectedVault?.icon || ''} ${selectedVault?.name || defaultVaultId}（点选具体库即刻锁定生效）`
                    )
            ),
            e('button', {
              type: 'button',
              className: 'gmm-sm-btn',
              onClick: () => {
                patchStore({ tab: 'vaults' });
                setOpen(true);
              },
            }, '⚙ 新建 / 管理库')
          ),
          e('div', { className: 'gmm-muted', style: { marginTop: 4 } }, 'GPT 会话自动使用 GPT 专属库；Gemini 会话使用其他类型库。已锁定会话切换模型时会跳过记忆读写。'),
          e('div', { className: 'gmm-hero-pills' },
            vaults.map((v) => {
              const on = selectedId === v.id;
              return e('button', {
                key: v.id,
                type: 'button',
                className: `gmm-hero-pill${on ? ' on' : ''}`,
                disabled: Boolean(busyId),
                title: v.description || `使用独立记忆库「${v.name}」`,
                onClick: () => onPick(v.id),
              },
                e('span', null, v.icon || '📁'),
                e('span', null, v.name),
                e('span', { className: 'gmm-hero-cnt' }, `${v.counts?.total || 0}`),
                on ? e('span', null, '✓') : null
              );
            }),
            e('button', {
              type: 'button',
              className: `gmm-hero-pill none${selectedId === NONE_VAULT_ID ? ' on' : ''}`,
              disabled: Boolean(busyId),
              title: '本窗口完全不读取、不注入、不记录任何长期记忆',
              onClick: () => onPick(NONE_VAULT_ID),
            },
              e('span', null, '🚫'),
              e('span', null, '纯净无记忆'),
              selectedId === NONE_VAULT_ID ? e('span', null, '✓') : null
            )
          ),
          errText ? e('div', { className: 'gmm-banner err', style: { padding: '4px 8px' } }, errText) : null
        )
      );
    }

    function HeaderButton(props) {
      const s = useStore();
      const sid = props?.activeSessionId || '';

      useEffect(() => {
        if (sid && store.activeSessionId !== sid) {
          patchStore({ activeSessionId: sid, viewVaultId: '' });
          refreshState('');
        }
      }, [sid]);

      const enabled = s.state?.prefs?.enabled !== false;
      const binding = (sid && s.bindingsBySession && s.bindingsBySession[sid])
        || (s.activeSessionId === sid ? s.currentSessionBinding : null);

      // 纯净无记忆模式下：会话顶栏直接隐身，当成没有装记忆插件一样（仍可随时按 Alt+M 或从侧栏切入具体记忆库）
      if (!enabled || binding?.vaultId === NONE_VAULT_ID) {
        return null;
      }

      const defaultVault = findVault(s, s.state?.prefs?.defaultVaultId || 'daily');
      let label = 'AI 记忆';
      let title = 'Gemini / GPT 专属多记忆库管理 (Alt+M)';

      if (binding) {
        const v = findVault(s, binding.vaultId);
        const icon = v?.icon || binding.vaultIcon || '📁';
        const name = v?.name || binding.vaultName || binding.vaultId;
        const count = v?.counts?.total;
        label = `${binding.locked ? '🔒 ' : ''}${icon} ${name}${typeof count === 'number' && binding.vaultId !== NONE_VAULT_ID ? ` (${count})` : ''}`;
        title = binding.locked
          ? `本会话已强制锁定记忆库「${name}」（禁止中途切换防污染） · Alt+M`
          : `本会话已预选「${name}」（首轮对话后自动锁定） · Alt+M`;
      } else if (s.state?.prefs?.sessionBindMode === 'strict-manual') {
        label = '⚪ 未选记忆库';
        title = '严格手动模式：请点此为本会话选择独立记忆库 · Alt+M';
      } else if (defaultVault) {
        label = `${defaultVault.icon || '💬'} ${defaultVault.name} · 未锁`;
        title = `新会话按模型选库：GPT 自动使用专属记忆库；Gemini 使用「${defaultVault.name}」 · Alt+M`;
      }

      return e('button', {
        type: 'button',
        className: `gmm-btn${s.open ? ' active' : ''}`,
        title,
        onClick: () => setOpen(!s.open),
      },
        e('span', { className: `gmm-dot${enabled ? '' : ' off'}` }),
        e('span', null, label)
      );
    }

    function SidebarButton() {
      const s = useStore();
      const enabled = s.state?.prefs?.enabled !== false;
      const total = s.state?.grandCounts?.total || 0;
      const vCount = s.state?.grandCounts?.vaultCount || 0;
      return e('button', {
        type: 'button',
        className: `gmm-btn gmm-sidebar-btn${s.open ? ' active' : ''}`,
        onClick: () => setOpen(!s.open),
      },
        e('span', { className: 'gmm-row' },
          e('span', { className: `gmm-dot${enabled ? '' : ' off'}` }),
          e(SparkIcon, { size: 14 }),
          e('span', null, 'Gemini / GPT 多记忆库')
        ),
        e('span', { className: 'gmm-badge gem' }, `${vCount}库·${total}条`)
      );
    }

    function formatTime(ts) {
      if (!ts) return '';
      try {
        const d = new Date(ts);
        return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      } catch {
        return '';
      }
    }

    function SessionLockBar({ s }) {
      const sid = s.activeSessionId;
      const binding = (sid && s.bindingsBySession && s.bindingsBySession[sid]) || s.currentSessionBinding;
      const vaults = s.state?.vaults || [];
      const [pick, setPick] = useState(binding?.vaultId || s.state?.prefs?.defaultVaultId || 'daily');
      const [msg, setMsg] = useState(null);

      useEffect(() => {
        setPick(binding?.vaultId || s.state?.prefs?.defaultVaultId || 'daily');
      }, [binding?.vaultId, s.state?.prefs?.defaultVaultId, sid]);

      if (!sid) {
        return e('div', { className: 'gmm-lockbar' },
          e('div', { className: 'gmm-muted' }, '当前未进入具体会话：下面可自由管理所有独立记忆库、创建快照备份，或设置新会话默认记忆库。')
        );
      }

      if (binding?.locked && binding.vaultId !== NONE_VAULT_ID) {
        return e('div', { className: 'gmm-lockbar locked' },
          e('div', { className: 'gmm-row', style: { justifyContent: 'space-between' } },
            e('div', { style: { fontWeight: 600 } }, `🔒 本会话已强制锁定：${binding.vaultIcon || ''} ${binding.vaultName}`),
            e('span', { className: 'gmm-badge ok' }, '防污染锁定中')
          ),
          e('div', { className: 'gmm-muted' }, '为彻底避免不同场景记忆串味，已锁定会话禁止中途切换记忆库；如需使用其他记忆库，请新建一个会话。')
        );
      }

      const isFromNone = binding?.vaultId === NONE_VAULT_ID;
      const selectablePick = isFromNone && pick === NONE_VAULT_ID
        ? (vaults[0]?.id || 'daily')
        : pick;

      async function handleBind(lockNow) {
        setMsg(null);
        const target = isFromNone ? selectablePick : pick;
        const res = await bindSessionVault(sid, target, lockNow);
        if (res?.ok) {
          setMsg({
            ok: true,
            text: isFromNone
              ? '已从无记忆模式切换并启用该记忆库（后续将锁定防污染）'
              : (lockNow ? '已锁定到当前会话，绝不串库' : '已为当前会话预选记忆库（首轮匹配模型对话后自动锁定）'),
          });
        } else {
          setMsg({ ok: false, text: res?.error || '绑定失败' });
        }
      }

      if (isFromNone) {
        return e('div', { className: 'gmm-lockbar none' },
          e('div', { className: 'gmm-row', style: { justifyContent: 'space-between' } },
            e('span', { style: { fontWeight: 600 } }, '🚫 当前处于纯净无记忆模式（可随时切入记忆库）'),
            e('span', { className: 'gmm-badge' }, '无记忆')
          ),
          e('div', { className: 'gmm-row' },
            e('select', {
              className: 'gmm-sel',
              style: { flex: 1, height: 27 },
              value: selectablePick,
              onChange: (ev) => setPick(ev.target.value),
            },
              vaults.map((v) => e('option', { key: v.id, value: v.id }, `${v.icon || '📁'} ${v.name} (${v.counts?.total || 0}条)`))
            ),
            e('button', { type: 'button', className: 'gmm-sm-btn pri', onClick: () => handleBind(true) }, '切换到此库')
          ),
          e('div', { className: 'gmm-muted' }, '无记忆会话尚未加载过其他记忆，可安全单向切换到一个记忆库；切入后将自动锁定防污染。'),
          msg ? e('div', { className: `gmm-banner ${msg.ok ? 'ok' : 'err'}`, style: { padding: '5px 8px' } }, msg.text) : null
        );
      }

      return e('div', { className: 'gmm-lockbar' },
        e('div', { className: 'gmm-row', style: { justifyContent: 'space-between' } },
          e('span', { style: { fontWeight: 600 } }, '🛡️ 为当前会话选择记忆库（选定具体库即刻锁定生效）'),
          e('span', { className: 'gmm-badge warn' }, '未锁定')
        ),
        e('div', { className: 'gmm-row' },
          e('select', {
            className: 'gmm-sel',
            style: { flex: 1, height: 27 },
            value: pick,
            onChange: (ev) => setPick(ev.target.value),
          },
            vaults.map((v) => e('option', { key: v.id, value: v.id }, `${v.icon || '📁'} ${v.name} (${v.counts?.total || 0}条)`)),
            e('option', { value: NONE_VAULT_ID }, '🚫 纯净无记忆（不锁定，随时可切入其他库）')
          ),
          e('button', {
            type: 'button',
            className: 'gmm-sm-btn pri',
            onClick: () => handleBind(pick !== NONE_VAULT_ID),
          }, pick === NONE_VAULT_ID ? '设为无记忆' : '选定并锁定')
        ),
        msg ? e('div', { className: `gmm-banner ${msg.ok ? 'ok' : 'err'}`, style: { padding: '5px 8px' } }, msg.text) : null
      );
    }

    function MemoriesTab({ s }) {
      const vaults = s.state?.vaults || [];
      const activeVault = findVault(s, s.viewVaultId) || vaults[0] || null;
      const catLabels = activeVault?.categoryLabels || DEFAULT_CAT_LABELS;

      const [q, setQ] = useState('');
      const [cat, setCat] = useState('all');
      const [showTrash, setShowTrash] = useState(false);
      const [adding, setAdding] = useState(false);
      const [draft, setDraft] = useState({ content: '', category: 'preference', tags: '', importance: 4, pinned: false });
      const [editId, setEditId] = useState(null);
      const [editForm, setEditForm] = useState({ content: '', category: 'preference', tags: '', importance: 4, pinned: false });
      const [msg, setMsg] = useState(null);

      const archivedList = (s.archivedMemories || []).filter((m) => {
        if (q.trim()) {
          const hay = `${m.content} ${(m.tags || []).join(' ')} ${m.archivedReason || ''}`.toLowerCase();
          if (!hay.includes(q.trim().toLowerCase())) return false;
        }
        return true;
      });

      const list = (s.memories || []).filter((m) => {
        if (m.archived) return false;
        if (cat !== 'all' && m.category !== cat) return false;
        if (q.trim()) {
          const hay = `${m.content} ${(m.tags || []).join(' ')}`.toLowerCase();
          if (!hay.includes(q.trim().toLowerCase())) return false;
        }
        return true;
      });

      async function handleRestoreMemory(m) {
        const res = await apiFetch('/memories/restore', {
          method: 'POST',
          body: JSON.stringify({ id: m.id, vaultId: activeVault?.id }),
        });
        if (res?.ok) {
          setMsg({ ok: true, text: '已找回并强化该条记忆（重置艾宾浩斯曲线）' });
          refreshState(activeVault?.id);
        }
      }

      async function handlePurgeTrash() {
        const res = await apiFetch('/memories/purge-archived', {
          method: 'POST',
          body: JSON.stringify({ vaultId: activeVault?.id }),
        });
        if (res?.ok) {
          setMsg({ ok: true, text: `已彻底清空 ${res.purged || 0} 条已遗忘记忆` });
          refreshState(activeVault?.id);
        }
      }

      async function handleRunSweep() {
        const res = await apiFetch('/ebbinghaus/sweep', {
          method: 'POST',
          body: JSON.stringify({ vaultId: activeVault?.id }),
        });
        if (res?.ok) {
          setMsg({
            ok: true,
            text: res.forgottenCount > 0
              ? `艾宾浩斯巡检完成：${res.forgottenCount} 条保持率低于 ${res.thresholdPct}% 的记忆已移入遗忘回收站`
              : `艾宾浩斯巡检完成：当前没有低于 ${res.thresholdPct}% 保持率的记忆`,
          });
          refreshState(activeVault?.id);
        }
      }

      async function handleAdd() {
        if (!draft.content.trim() || !activeVault) return;
        const res = await apiFetch('/memories', {
          method: 'POST',
          body: JSON.stringify({
            vaultId: activeVault.id,
            content: draft.content.trim(),
            category: draft.category,
            tags: draft.tags,
            importance: Number(draft.importance) || 4,
            pinned: Boolean(draft.pinned),
          }),
        });
        if (res?.ok) {
          setDraft({ content: '', category: 'preference', tags: '', importance: 4, pinned: false });
          setAdding(false);
          setMsg({ ok: true, text: `已写入独立记忆库「${activeVault.name}」` });
          refreshState(activeVault.id);
        } else {
          setMsg({ ok: false, text: res?.error || '添加失败' });
        }
      }

      async function handleTogglePin(m) {
        await apiFetch('/memories/update', {
          method: 'PUT',
          body: JSON.stringify({ id: m.id, vaultId: activeVault?.id, pinned: !m.pinned }),
        });
        refreshState(activeVault?.id);
      }

      async function handleDelete(m) {
        await apiFetch('/memories/delete', {
          method: 'POST',
          body: JSON.stringify({ id: m.id, vaultId: activeVault?.id }),
        });
        refreshState(activeVault?.id);
      }

      async function handleSaveEdit() {
        if (!editId || !editForm.content.trim()) return;
        const res = await apiFetch('/memories/update', {
          method: 'PUT',
          body: JSON.stringify({
            id: editId,
            vaultId: activeVault?.id,
            content: editForm.content.trim(),
            category: editForm.category,
            tags: editForm.tags,
            importance: Number(editForm.importance) || 3,
            pinned: Boolean(editForm.pinned),
          }),
        });
        if (res?.ok) {
          setEditId(null);
          refreshState(activeVault?.id);
        }
      }

      return e(React.Fragment, null,
        e('div', { className: 'gmm-col', style: { gap: 5 } },
          e('div', { className: 'gmm-muted' }, '当前浏览/管理的独立记忆库（切换查看绝不影响已锁定的会话）：'),
          e('div', { className: 'gmm-chips' },
            vaults.map((v) => e('button', {
              key: v.id,
              type: 'button',
              className: `gmm-chip${activeVault?.id === v.id ? ' on' : ''}`,
              onClick: () => { setCat('all'); setEditId(null); setMsg(null); selectViewVault(v.id); },
            }, `${v.icon || '📁'} ${v.name} (${v.counts?.total || 0})`))
          )
        ),

        e('div', { className: 'gmm-row' },
          e('input', {
            className: 'gmm-in',
            placeholder: showTrash ? `在「${activeVault?.name || ''}」遗忘回收站中搜索...` : `在「${activeVault?.name || ''}」中搜索记忆...`,
            value: q,
            onChange: (ev) => setQ(ev.target.value),
          }),
          !showTrash
            ? e('button', {
                type: 'button',
                className: 'gmm-act pri',
                onClick: () => { setAdding(!adding); setMsg(null); },
              }, adding ? '取消' : '+ 记一条')
            : null,
          e('button', {
            type: 'button',
            className: `gmm-act${showTrash ? ' pri' : ''}`,
            onClick: () => { setShowTrash(!showTrash); setAdding(false); setEditId(null); setMsg(null); },
          }, showTrash ? '← 返回活跃' : `🌫️ 遗忘箱 (${(s.archivedMemories || []).length})`)
        ),

        !showTrash
          ? e('div', { className: 'gmm-chips' },
              e('button', { type: 'button', className: `gmm-chip${cat === 'all' ? ' on' : ''}`, onClick: () => setCat('all') }, '全部'),
              CAT_ORDER.map((cid) => e('button', {
                key: cid,
                type: 'button',
                className: `gmm-chip${cat === cid ? ' on' : ''}`,
                onClick: () => setCat(cid),
              }, catLabels[cid]?.label || DEFAULT_CAT_LABELS[cid].label))
            )
          : e('div', { className: 'gmm-row', style: { justifyContent: 'space-between' } },
              e('span', { className: 'gmm-muted' }, '被艾宾浩斯曲线自动淡忘或对话要求遗忘的记忆会暂存此处，随时可找回。'),
              e('div', { className: 'gmm-row' },
                e('button', { type: 'button', className: 'gmm-sm-btn pri', onClick: handleRunSweep }, '立即巡检'),
                archivedList.length > 0
                  ? e('button', { type: 'button', className: 'gmm-sm-btn danger', onClick: handlePurgeTrash }, '清空')
                  : null
              )
            ),

        msg ? e('div', { className: `gmm-banner ${msg.ok ? 'ok' : 'err'}` }, msg.text) : null,

        showTrash
          ? (archivedList.length === 0
              ? e('div', { className: 'gmm-card', style: { alignItems: 'center', padding: '18px 12px', textAlign: 'center' } },
                  e('div', { style: { fontWeight: 600 } }, '遗忘回收站是空的'),
                  e('div', { className: 'gmm-muted' }, '久未提及且保持率跌破阈值的非置顶记忆会自动淡忘归档到这里。')
                )
              : archivedList.map((m) => e('div', { key: m.id, className: 'gmm-mem', style: { opacity: 0.84 } },
                  e('div', { className: 'gmm-row', style: { justifyContent: 'space-between' } },
                    e('div', { className: 'gmm-row' },
                      e('span', { className: 'gmm-badge' }, catLabels[m.category]?.shortLabel || '记忆'),
                      e('span', { className: 'gmm-badge warn' }, '已遗忘')
                    ),
                    e('div', { className: 'gmm-row' },
                      e('button', { type: 'button', className: 'gmm-sm-btn pri', onClick: () => handleRestoreMemory(m) }, '💡 想起来'),
                      e('button', { type: 'button', className: 'gmm-sm-btn danger', onClick: () => handleDelete(m) }, '彻底删')
                    )
                  ),
                  e('div', { className: 'gmm-mem-text' }, m.content),
                  e('div', { className: 'gmm-muted' }, `${m.archivedReason || '已归档'} · ${formatTime(m.archivedAt || m.updatedAt)}`)
                ))
            )
          : null,

        !showTrash && adding ? e('div', { className: 'gmm-card' },
          e('div', { className: 'gmm-card-title' }, `新增到「${activeVault?.icon || ''} ${activeVault?.name || ''}」`),
          e('textarea', {
            className: 'gmm-ta',
            placeholder: activeVault?.kind === 'coding'
              ? '例如：用户偏好 TypeScript + pnpm，注释用中文，提交代码前必须跑烟雾测试'
              : activeVault?.kind === 'roleplay'
                ? '例如：设定角色拥有蓝紫色猫耳，口癖是句尾带喵'
                : '例如：用户喜欢喝热拿铁，晚上写代码时喜欢温柔一点的陪伴',
            value: draft.content,
            onChange: (ev) => setDraft({ ...draft, content: ev.target.value }),
          }),
          e('div', { className: 'gmm-grid2' },
            e('select', {
              className: 'gmm-sel',
              value: draft.category,
              onChange: (ev) => setDraft({ ...draft, category: ev.target.value }),
            }, CAT_ORDER.map((cid) => e('option', { key: cid, value: cid }, catLabels[cid]?.label || DEFAULT_CAT_LABELS[cid].label))),
            e('input', {
              className: 'gmm-in',
              placeholder: '标签（逗号分隔）',
              value: draft.tags,
              onChange: (ev) => setDraft({ ...draft, tags: ev.target.value }),
            })
          ),
          e('div', { className: 'gmm-row', style: { justifyContent: 'space-between' } },
            e('label', { className: 'gmm-chk' },
              e('input', { type: 'checkbox', checked: draft.pinned, onChange: (ev) => setDraft({ ...draft, pinned: ev.target.checked }) }),
              '置顶到本库核心档案'
            ),
            e('button', { type: 'button', className: 'gmm-act pri', onClick: handleAdd }, '保存')
          )
        ) : null,

        !showTrash && (list.length === 0
          ? e('div', { className: 'gmm-card', style: { alignItems: 'center', padding: '18px 12px', textAlign: 'center' } },
              e('div', { style: { fontWeight: 600 } }, `「${activeVault?.name || ''}」目前还没有记忆`),
              e('div', { className: 'gmm-muted' }, activeVault?.description || '新建会话并绑定本记忆库后，匹配模型的对话会自动沉淀专属记忆。')
            )
          : list.map((m) => {
              const ebb = m.ebbinghaus || null;
              const pct = ebb ? ebb.retentionPct : 100;
              const barCls = ebb?.protected ? 'pin' : (pct >= 60 ? 'hi' : pct >= 30 ? 'mid' : 'lo');
              const ebbTip = ebb?.protected
                ? '置顶核心档案 · 永久免疫自动遗忘'
                : (ebb ? `艾宾浩斯保持率 ${pct}% · 牢固度 ${ebb.stabilityDays} 天 · 预计 ${ebb.daysUntilForget} 天无提及后淡忘` : '');
              return editId === m.id
                ? e('div', { key: m.id, className: 'gmm-card' },
                    e('textarea', { className: 'gmm-ta', value: editForm.content, onChange: (ev) => setEditForm({ ...editForm, content: ev.target.value }) }),
                    e('div', { className: 'gmm-grid2' },
                      e('select', {
                        className: 'gmm-sel',
                        value: editForm.category,
                        onChange: (ev) => setEditForm({ ...editForm, category: ev.target.value }),
                      }, CAT_ORDER.map((cid) => e('option', { key: cid, value: cid }, catLabels[cid]?.label || DEFAULT_CAT_LABELS[cid].label))),
                      e('input', { className: 'gmm-in', value: editForm.tags, placeholder: '标签', onChange: (ev) => setEditForm({ ...editForm, tags: ev.target.value }) })
                    ),
                    e('div', { className: 'gmm-row', style: { justifyContent: 'space-between' } },
                      e('label', { className: 'gmm-chk' },
                        e('input', { type: 'checkbox', checked: editForm.pinned, onChange: (ev) => setEditForm({ ...editForm, pinned: ev.target.checked }) }),
                        '置顶'
                      ),
                      e('div', { className: 'gmm-row' },
                        e('button', { type: 'button', className: 'gmm-sm-btn', onClick: () => setEditId(null) }, '取消'),
                        e('button', { type: 'button', className: 'gmm-sm-btn pri', onClick: handleSaveEdit }, '保存')
                      )
                    )
                  )
                : e('div', { key: m.id, className: `gmm-mem${m.pinned ? ' pinned' : ''}` },
                    e('div', { className: 'gmm-row', style: { justifyContent: 'space-between' } },
                      e('div', { className: 'gmm-row' },
                        e('span', { className: 'gmm-badge gem' }, catLabels[m.category]?.shortLabel || DEFAULT_CAT_LABELS[m.category]?.shortLabel || '记忆'),
                        m.pinned ? e('span', { className: 'gmm-badge ok' }, '★ 置顶') : null,
                        e('span', { className: 'gmm-muted' }, '★'.repeat(Math.max(1, Math.min(5, m.importance || 3))))
                      ),
                      e('div', { className: 'gmm-row' },
                        e('button', { type: 'button', className: 'gmm-sm-btn', onClick: () => handleTogglePin(m) }, m.pinned ? '取消置顶' : '置顶'),
                        e('button', {
                          type: 'button',
                          className: 'gmm-sm-btn',
                          onClick: () => {
                            setEditId(m.id);
                            setEditForm({
                              content: m.content,
                              category: m.category,
                              tags: (m.tags || []).join(', '),
                              importance: m.importance || 3,
                              pinned: Boolean(m.pinned),
                            });
                          },
                        }, '编辑'),
                        e('button', { type: 'button', className: 'gmm-sm-btn danger', onClick: () => handleDelete(m) }, '删除')
                      )
                    ),
                    e('div', { className: 'gmm-mem-text' }, m.content),
                    ebb
                      ? e('div', { className: 'gmm-ret-wrap', title: ebbTip },
                          e('div', { className: 'gmm-ret-bar' },
                            e('div', { className: `gmm-ret-fill ${barCls}`, style: { width: `${Math.max(4, Math.min(100, pct))}%` } })
                          ),
                          e('span', { className: 'gmm-muted', style: { minWidth: 64, textAlign: 'right' } },
                            ebb.protected ? '∞ 永不遗忘' : `保持 ${pct}%`
                          )
                        )
                      : null,
                    e('div', { className: 'gmm-row', style: { justifyContent: 'space-between', flexWrap: 'wrap' } },
                      e('div', { className: 'gmm-row', style: { flexWrap: 'wrap' } },
                        (m.tags || []).map((t) => e('span', { key: t, className: 'gmm-badge' }, `#${t}`))
                      ),
                      e('span', { className: 'gmm-muted' }, `召回 ${m.recallCount || 0} 次 · ${formatTime(m.updatedAt)}`)
                    )
                  );
            }))
      );
    }

    function VaultsAndBackupsTab({ s }) {
      const vaults = s.state?.vaults || [];
      const backups = s.backups || [];
      const bindings = s.state?.sessionBindings || [];
      const defaultVaultId = s.state?.prefs?.defaultVaultId || 'daily';

      const [creating, setCreating] = useState(false);
      const [newVault, setNewVault] = useState({ name: '', kind: 'custom', icon: '✨', description: '', companionStyle: 'warm', systemHint: '', cloneFromVaultId: '' });
      const [backupLabel, setBackupLabel] = useState('');
      const [msg, setMsg] = useState(null);

      async function setDefaultVault(vid) {
        const res = await apiFetch('/prefs', { method: 'PUT', body: JSON.stringify({ defaultVaultId: vid }) });
        if (res?.ok) {
          setMsg({ ok: true, text: '已更新「新会话默认记忆库」（不影响已锁定的老会话）' });
          refreshState();
        }
      }

      async function handleCreateVault() {
        if (!newVault.name.trim()) return;
        const res = await apiFetch('/vaults', { method: 'POST', body: JSON.stringify(newVault) });
        if (res?.ok) {
          setCreating(false);
          setNewVault({ name: '', kind: 'custom', icon: '✨', description: '', companionStyle: 'warm', systemHint: '', cloneFromVaultId: '' });
          setMsg({ ok: true, text: `已创建独立记忆库「${res.vault.name}」` });
          selectViewVault(res.vault.id);
        } else {
          setMsg({ ok: false, text: res?.error || '创建失败' });
        }
      }

      async function handleCloneVault(v) {
        const res = await apiFetch('/vaults', {
          method: 'POST',
          body: JSON.stringify({
            name: `${v.name} 副本`,
            kind: v.kind,
            icon: v.icon,
            description: `克隆自「${v.name}」的独立分支`,
            companionStyle: v.companionStyle,
            cloneFromVaultId: v.id,
          }),
        });
        if (res?.ok) {
          setMsg({ ok: true, text: `已克隆为独立记忆库「${res.vault.name}」（${res.clonedCount || 0} 条）` });
          refreshState();
        }
      }

      async function handleDeleteVault(v) {
        let res = await apiFetch('/vaults/delete', { method: 'POST', body: JSON.stringify({ id: v.id, force: false }) });
        if (!res?.ok && res?.code === 'VAULT_IN_USE') {
          res = await apiFetch('/vaults/delete', { method: 'POST', body: JSON.stringify({ id: v.id, force: true }) });
        }
        if (res?.ok) {
          setMsg({ ok: true, text: `已删除自定义库「${v.name}」（删除前已自动留底快照）` });
          refreshState('daily');
        } else {
          setMsg({ ok: false, text: res?.error || '删除失败' });
        }
      }

      async function handleCreateBackup(scope) {
        const vid = s.viewVaultId || defaultVaultId;
        const res = await apiFetch('/backups/create', {
          method: 'POST',
          body: JSON.stringify({ scope, vaultId: vid, label: backupLabel.trim() }),
        });
        if (res?.ok) {
          setBackupLabel('');
          setMsg({ ok: true, text: `已创建快照：${res.backup.label}（${res.backup.memoryCount} 条）` });
          refreshState();
        } else {
          setMsg({ ok: false, text: res?.error || '备份失败' });
        }
      }

      async function handleRestore(bak, mode) {
        const res = await apiFetch('/backups/restore', {
          method: 'POST',
          body: JSON.stringify({ id: bak.id, mode }),
        });
        if (res?.ok) {
          setMsg({
            ok: true,
            text: mode === 'new-vault'
              ? `已将快照恢复为全新独立记忆库「${res.vault?.name || ''}」（${res.restoredItems || 0} 条）`
              : mode === 'merge'
                ? `已合并恢复快照（新增 ${res.added || 0}，合并 ${res.merged || 0}）`
                : `已安全回滚恢复快照（原数据已自动留底快照）`,
          });
          refreshState();
        } else {
          setMsg({ ok: false, text: res?.error || '恢复失败' });
        }
      }

      async function handleDeleteBackup(bak) {
        await apiFetch('/backups/delete', { method: 'POST', body: JSON.stringify({ id: bak.id }) });
        refreshState();
      }

      async function handleExport(scope) {
        const vid = s.viewVaultId || defaultVaultId;
        const data = await apiFetch(`/memories/export?scope=${scope}&vaultId=${encodeURIComponent(vid)}`);
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = scope === 'all'
          ? `gemini-all-vaults-backup-${new Date().toISOString().slice(0, 10)}.json`
          : `gemini-vault-${vid}-${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }

      return e(React.Fragment, null,
        msg ? e('div', { className: `gmm-banner ${msg.ok ? 'ok' : 'err'}` }, msg.text) : null,

        e('div', { className: 'gmm-card' },
          e('div', { className: 'gmm-card-title' },
            e('span', null, '独立记忆库（彼此完全物理隔离）'),
            e('button', { type: 'button', className: 'gmm-sm-btn pri', onClick: () => setCreating(!creating) }, creating ? '取消' : '+ 新建记忆库')
          ),

          creating ? e('div', { className: 'gmm-col', style: { gap: 6, padding: 8, borderRadius: 8, background: 'rgba(139,92,246,.07)', border: '1px solid rgba(139,92,246,.22)' } },
            e('div', { className: 'gmm-grid2' },
              e('input', { className: 'gmm-in', placeholder: '记忆库名称（如 星空猫娘 / 论文搭子）', value: newVault.name, onChange: (ev) => setNewVault({ ...newVault, name: ev.target.value }) }),
              e('select', { className: 'gmm-sel', value: newVault.kind, onChange: (ev) => setNewVault({ ...newVault, kind: ev.target.value, cloneFromVaultId: '' }) },
                e('option', { value: 'daily' }, '日常聊天型'),
                e('option', { value: 'roleplay' }, '角色扮演型'),
                e('option', { value: 'coding' }, '编程伙伴型'),
                e('option', { value: 'gpt' }, 'GPT 专属型'),
                e('option', { value: 'custom' }, '自由定制型')
              )
            ),
            e('div', { className: 'gmm-grid2' },
              e('input', { className: 'gmm-in', placeholder: '图标 Emoji（如 🌌）', value: newVault.icon, onChange: (ev) => setNewVault({ ...newVault, icon: ev.target.value }) }),
              e('select', { className: 'gmm-sel', value: newVault.cloneFromVaultId, onChange: (ev) => setNewVault({ ...newVault, cloneFromVaultId: ev.target.value }) },
                e('option', { value: '' }, '从空白创建'),
                vaults.filter((v) => (v.kind === 'gpt') === (newVault.kind === 'gpt')).map((v) => e('option', { key: v.id, value: v.id }, `克隆自：${v.name} (${v.counts?.total || 0}条)`))
              )
            ),
            e('input', { className: 'gmm-in', placeholder: '简介（可选）', value: newVault.description, onChange: (ev) => setNewVault({ ...newVault, description: ev.target.value }) }),
            e('input', { className: 'gmm-in', placeholder: '专属系统提示补充（可选，例如角色背景或工程约束）', value: newVault.systemHint, onChange: (ev) => setNewVault({ ...newVault, systemHint: ev.target.value }) }),
            e('button', { type: 'button', className: 'gmm-act pri', onClick: handleCreateVault }, '创建独立记忆库')
          ) : null,

          vaults.map((v) => e('div', { key: v.id, className: `gmm-mem${defaultVaultId === v.id ? ' pinned' : ''}` },
            e('div', { className: 'gmm-row', style: { justifyContent: 'space-between' } },
              e('div', { className: 'gmm-row' },
                e('span', { style: { fontWeight: 600 } }, `${v.icon || '📁'} ${v.name}`),
                defaultVaultId === v.id ? e('span', { className: 'gmm-badge ok' }, '新会话默认') : null,
                e('span', { className: 'gmm-badge gem' }, `${v.counts?.total || 0} 条`)
              ),
              e('div', { className: 'gmm-row' },
                defaultVaultId !== v.id
                  ? e('button', { type: 'button', className: 'gmm-sm-btn pri', onClick: () => setDefaultVault(v.id) }, '设为默认')
                  : null,
                e('button', { type: 'button', className: 'gmm-sm-btn', onClick: () => handleCloneVault(v) }, '克隆'),
                !v.builtin
                  ? e('button', { type: 'button', className: 'gmm-sm-btn danger', onClick: () => handleDeleteVault(v) }, '删除')
                  : null
              )
            ),
            v.description ? e('div', { className: 'gmm-muted' }, v.description) : null,
            e('div', { className: 'gmm-muted' }, `ID: ${v.id} · 置顶 ${v.counts?.pinned || 0} 条 · 已锁定 ${v.boundSessions || 0} 个会话`)
          )),

          e('div', { className: `gmm-mem${defaultVaultId === NONE_VAULT_ID ? ' pinned' : ''}` },
            e('div', { className: 'gmm-row', style: { justifyContent: 'space-between' } },
              e('div', { className: 'gmm-row' },
                e('span', { style: { fontWeight: 600 } }, '🚫 纯净无记忆模式'),
                defaultVaultId === NONE_VAULT_ID ? e('span', { className: 'gmm-badge ok' }, '新会话默认') : null
              ),
              defaultVaultId !== NONE_VAULT_ID
                ? e('button', { type: 'button', className: 'gmm-sm-btn', onClick: () => setDefaultVault(NONE_VAULT_ID) }, '设为新会话默认')
                : null
            ),
            e('div', { className: 'gmm-muted' }, '不读取也不写入任何记忆，适合一次性敏感或纯工具任务。')
          )
        ),

        e('div', { className: 'gmm-card' },
          e('div', { className: 'gmm-card-title' },
            e('span', null, `快照备份与恢复 (${backups.length})`),
            e('div', { className: 'gmm-row' },
              e('button', { type: 'button', className: 'gmm-sm-btn', onClick: () => handleExport('vault') }, '导出当前库'),
              e('button', { type: 'button', className: 'gmm-sm-btn', onClick: () => handleExport('all') }, '导出全库')
            )
          ),
          e('div', { className: 'gmm-row' },
            e('input', {
              className: 'gmm-in',
              placeholder: '快照备注（可选，例如：猫娘剧情节点1）',
              value: backupLabel,
              onChange: (ev) => setBackupLabel(ev.target.value),
            })
          ),
          e('div', { className: 'gmm-row' },
            e('button', { type: 'button', className: 'gmm-act pri', style: { flex: 1 }, onClick: () => handleCreateBackup('vault') }, '备份当前浏览库'),
            e('button', { type: 'button', className: 'gmm-act', style: { flex: 1 }, onClick: () => handleCreateBackup('all') }, '备份全部记忆库')
          ),
          backups.length === 0
            ? e('div', { className: 'gmm-muted' }, '还没有快照备份，点击上方按钮即可随时留底。')
            : backups.slice(0, 15).map((bak) => e('div', { key: bak.id, className: 'gmm-mem' },
                e('div', { className: 'gmm-row', style: { justifyContent: 'space-between' } },
                  e('div', { className: 'gmm-row' },
                    e('span', { className: `gmm-badge ${bak.scope === 'all' ? 'ok' : 'gem'}` }, bak.scope === 'all' ? '全库' : bak.vaultName),
                    e('span', { style: { fontWeight: 600 } }, bak.label)
                  ),
                  e('span', { className: 'gmm-muted' }, formatTime(bak.createdAt))
                ),
                e('div', { className: 'gmm-row', style: { justifyContent: 'space-between', flexWrap: 'wrap' } },
                  e('span', { className: 'gmm-muted' }, `${bak.memoryCount} 条记忆`),
                  e('div', { className: 'gmm-row' },
                    e('button', { type: 'button', className: 'gmm-sm-btn pri', onClick: () => handleRestore(bak, 'replace') }, '回滚覆盖'),
                    e('button', { type: 'button', className: 'gmm-sm-btn', onClick: () => handleRestore(bak, 'merge') }, '合并'),
                    bak.scope !== 'all'
                      ? e('button', { type: 'button', className: 'gmm-sm-btn', onClick: () => handleRestore(bak, 'new-vault') }, '恢复为新库')
                      : null,
                    e('button', { type: 'button', className: 'gmm-sm-btn danger', onClick: () => handleDeleteBackup(bak) }, '删')
                  )
                )
              ))
        ),

        e('div', { className: 'gmm-card' },
          e('div', { className: 'gmm-card-title' }, `会话单库锁定记录 (最近 ${bindings.length} 条)`),
          bindings.length === 0
            ? e('div', { className: 'gmm-muted' }, '暂无已锁定会话。')
            : bindings.slice(0, 10).map((b) => e('div', { key: b.sessionId, className: 'gmm-row', style: { justifyContent: 'space-between', fontSize: 11.5 } },
                e('span', { className: 'gmm-mono gmm-muted' }, `${b.sessionId.slice(0, 22)}…`),
                e('span', { className: `gmm-badge ${b.locked ? 'ok' : 'warn'}` }, `${b.locked ? '🔒 ' : ''}${b.vaultIcon || ''} ${b.vaultName}`)
              ))
        )
      );
    }

    function ActivityTab({ s }) {
      const stats = s.state?.stats || {};
      const act = s.activity || [];
      return e(React.Fragment, null,
        e('div', { className: 'gmm-card' },
          e('div', { className: 'gmm-card-title' },
            e('span', null, '防污染隔离与运行统计'),
            e('span', { className: 'gmm-badge gem' }, 'Gemini / GPT')
          ),
          e('div', { className: 'gmm-grid2' },
            e('div', null, e('div', { className: 'gmm-muted' }, '自动召回回合'), e('div', { style: { fontWeight: 600, fontSize: 15 } }, stats.recalledTurns || 0)),
            e('div', null, e('div', { className: 'gmm-muted' }, '后台提炼回合'), e('div', { style: { fontWeight: 600, fontSize: 15 } }, stats.extractedTurns || 0)),
            e('div', null, e('div', { className: 'gmm-muted' }, '跳过非目标模型'), e('div', { style: { fontWeight: 600, fontSize: 15 } }, stats.skippedNonGeminiCount || 0)),
            e('div', null, e('div', { className: 'gmm-muted' }, '拦截跨库切换次数'), e('div', { style: { fontWeight: 600, fontSize: 15 } }, stats.blockedCrossVaultSwitches || 0))
          ),
          stats.lastRouteSeen
            ? e('div', { className: 'gmm-muted gmm-mono' },
                `最近路由：${stats.lastRouteSeen.provider || '-'} / ${stats.lastRouteSeen.model || '-'} → ${stats.lastRouteSeen.matched ? `✓ ${stats.lastRouteSeen.vaultName || '生效'}` : '✕ 跳过'}`
              )
            : null
        ),

        act.length === 0
          ? e('div', { className: 'gmm-card' }, e('div', { className: 'gmm-muted' }, '暂无自动召回或提炼动态。'))
          : act.map((item) => e('div', { key: item.id, className: 'gmm-mem' },
              e('div', { className: 'gmm-row', style: { justifyContent: 'space-between' } },
                e('div', { className: 'gmm-row' },
                  e('span', { className: `gmm-badge ${item.kind === 'extract' ? 'ok' : item.kind === 'recall' ? 'gem' : ''}` },
                    item.kind === 'extract' ? '自动提炼' : item.kind === 'recall' ? '自动召回' : item.kind === 'backup' ? '备份恢复' : '系统'
                  ),
                  item.vaultName ? e('span', { className: 'gmm-badge' }, `${item.vaultIcon || ''} ${item.vaultName}`) : null
                ),
                e('span', { className: 'gmm-muted' }, formatTime(item.time))
              ),
              e('div', { style: { fontWeight: 500 } }, item.summary || ''),
              item.route?.model
                ? e('div', { className: 'gmm-muted gmm-mono' }, `${item.route.provider || ''} / ${item.route.model}${item.method ? ` · ${item.method}` : ''}`)
                : null,
              Array.isArray(item.items) && item.items.length > 0
                ? e('div', { className: 'gmm-col' },
                    item.items.slice(0, 4).map((sub, idx) =>
                      e('div', { key: idx, className: 'gmm-muted' }, `• ${sub.op ? `[${sub.op}] ` : ''}${sub.content || ''}`)
                    )
                  )
                : null
            ))
      );
    }

    function SettingsTab({ s }) {
      const p = s.state?.prefs || {};
      const secretMeta = s.state?.extractorSecret || {};
      const [form, setForm] = useState({
        enabled: p.enabled !== false,
        autoInject: p.autoInject !== false,
        autoExtract: p.autoExtract !== false,
        strictSessionLock: p.strictSessionLock !== false,
        sessionBindMode: p.sessionBindMode || 'auto-default',
        excludeChatProxy: p.excludeChatProxy !== false,
        skipSubagents: p.skipSubagents !== false,
        companionStyle: p.companionStyle || 'warm',
        extractorMode: p.extractorMode || 'endpoint',
        extractorProvider: p.extractorProvider || '',
        extractorModel: p.extractorModel || '',
        extractorBaseURLs: (p.extractorBaseURLs || []).join(', '),
        extractorApiKey: '',
        excludeProviders: (p.excludeProviders || ['gemini-at-chat']).join(', '),
        includeProviders: (p.includeProviders || []).join(', '),
        modelPatterns: (p.modelPatterns || ['gemini', 'gpt']).join(', '),
        maxRecallItems: p.maxRecallItems || 6,
        maxPinnedInSystem: p.maxPinnedInSystem || 8,
        ebbinghausEnabled: p.ebbinghausEnabled !== false,
        ebbinghausProtectPinned: p.ebbinghausProtectPinned !== false,
        ebbinghausThresholdPct: Math.round((p.ebbinghausThreshold ?? 0.15) * 100),
        ebbinghausDecayScale: p.ebbinghausDecayScale ?? 1.0,
      });
      const [saveMsg, setSaveMsg] = useState(null);
      const [probeBusy, setProbeBusy] = useState(false);
      const [probeRes, setProbeRes] = useState(null);
      const [testProvider, setTestProvider] = useState('gemini');
      const [testModel, setTestModel] = useState('gemini-4-neon');
      const [testRes, setTestRes] = useState(null);

      useEffect(() => {
        setForm((prev) => ({
          enabled: p.enabled !== false,
          autoInject: p.autoInject !== false,
          autoExtract: p.autoExtract !== false,
          strictSessionLock: p.strictSessionLock !== false,
          sessionBindMode: p.sessionBindMode || 'auto-default',
          excludeChatProxy: p.excludeChatProxy !== false,
          skipSubagents: p.skipSubagents !== false,
          companionStyle: p.companionStyle || 'warm',
          extractorMode: p.extractorMode || 'endpoint',
          extractorProvider: p.extractorProvider || '',
          extractorModel: p.extractorModel || '',
          extractorBaseURLs: (p.extractorBaseURLs || []).join(', '),
          extractorApiKey: prev.extractorApiKey || '',
          excludeProviders: (p.excludeProviders || ['gemini-at-chat']).join(', '),
          includeProviders: (p.includeProviders || []).join(', '),
          modelPatterns: (p.modelPatterns || ['gemini', 'gpt']).join(', '),
          maxRecallItems: p.maxRecallItems || 6,
          maxPinnedInSystem: p.maxPinnedInSystem || 8,
          ebbinghausEnabled: p.ebbinghausEnabled !== false,
          ebbinghausProtectPinned: p.ebbinghausProtectPinned !== false,
          ebbinghausThresholdPct: Math.round((p.ebbinghausThreshold ?? 0.15) * 100),
          ebbinghausDecayScale: p.ebbinghausDecayScale ?? 1.0,
        }));
      }, [s.state?.prefs]);

      async function save() {
        setSaveMsg(null);
        const payload = {
          ...form,
          maxRecallItems: Number(form.maxRecallItems) || 6,
          maxPinnedInSystem: Number(form.maxPinnedInSystem) || 8,
          ebbinghausThreshold: Math.max(5, Math.min(50, Number(form.ebbinghausThresholdPct) || 15)) / 100,
          ebbinghausDecayScale: Math.max(0.2, Math.min(5, Number(form.ebbinghausDecayScale) || 1.0)),
        };
        delete payload.ebbinghausThresholdPct;
        if (!payload.extractorApiKey || !payload.extractorApiKey.trim()) delete payload.extractorApiKey;
        const res = await apiFetch('/prefs', { method: 'PUT', body: JSON.stringify(payload) });
        if (res?.ok) setForm((prev) => ({ ...prev, extractorApiKey: '' }));
        setSaveMsg(res?.ok ? { ok: true, text: '设置已保存并立即生效' } : { ok: false, text: res?.error || '保存失败' });
        refreshState();
      }

      async function runProbeEndpoint() {
        setProbeBusy(true);
        setProbeRes(null);
        try {
          const res = await apiFetch('/probe-endpoint', {
            method: 'POST',
            body: JSON.stringify({
              baseURLs: form.extractorBaseURLs,
              ...(form.extractorApiKey.trim() ? { apiKey: form.extractorApiKey.trim() } : {}),
            }),
          });
          setProbeRes(res);
        } finally {
          setProbeBusy(false);
        }
      }

      async function runRouteTest() {
        const res = await apiFetch('/test-route', {
          method: 'POST',
          body: JSON.stringify({ provider: testProvider, model: testModel }),
        });
        if (res?.ok) setTestRes(res.verdict);
      }

      const chk = (key, label) => e('label', { className: 'gmm-chk' },
        e('input', { type: 'checkbox', checked: Boolean(form[key]), onChange: (ev) => setForm({ ...form, [key]: ev.target.checked }) }),
        label
      );

      return e(React.Fragment, null,
        e('div', { className: 'gmm-card' },
          e('div', { className: 'gmm-card-title' }, '隔离与记忆总控'),
          chk('enabled', '启用 Gemini / GPT 多记忆库插件'),
          chk('autoInject', '对话前自动检索并注入当前会话锁定库'),
          chk('autoExtract', '对话后后台全自动静默提炼到当前锁定库'),
          chk('strictSessionLock', '强制单会话单库锁定（锁定后禁止中途切库防污染）'),
          chk('excludeChatProxy', '自动排除纯聊天代理（含 gemini-at-chat / *-chat）'),
          chk('skipSubagents', '跳过子代理会话，不污染个人记忆'),
          e('div', { className: 'gmm-col' },
            e('label', { className: 'gmm-lbl' }, '新会话首次对话绑定策略'),
            e('select', {
              className: 'gmm-sel',
              value: form.sessionBindMode,
              onChange: (ev) => setForm({ ...form, sessionBindMode: ev.target.value }),
            },
              e('option', { value: 'auto-default' }, '自动锁定到「新会话默认记忆库」（发消息前可手选）'),
              e('option', { value: 'strict-manual' }, '严格手动选定（未主动选库前，新会话零注入、零记录）')
            )
          ),
          e('div', { className: 'gmm-col' },
            e('label', { className: 'gmm-lbl' }, '后台提炼小模型方式'),
            e('select', {
              className: 'gmm-sel',
              value: form.extractorMode,
              onChange: (ev) => setForm({ ...form, extractorMode: ev.target.value }),
            },
              e('option', { value: 'endpoint' }, '独立小模型节点（推荐，主备容灾）'),
              e('option', { value: 'auto' }, '自动复用当前原生 Gemini'),
              e('option', { value: 'custom' }, '指定 DSH 已有 Provider/Model'),
              e('option', { value: 'heuristic' }, '仅本地规则提炼（零 API 消耗）')
            )
          ),
          form.extractorMode === 'endpoint'
            ? e('div', { className: 'gmm-col', style: { gap: 6, padding: 8, borderRadius: 8, background: 'rgba(139,92,246,.07)', border: '1px solid rgba(139,92,246,.22)' } },
                e('div', { className: 'gmm-row', style: { justifyContent: 'space-between' } },
                  e('span', { className: 'gmm-lbl', style: { fontWeight: 600, opacity: 1 } }, '独立小模型节点（主备容灾）'),
                  e('span', { className: `gmm-badge ${secretMeta.hasApiKey ? 'ok' : 'warn'}` }, secretMeta.hasApiKey ? `Key: ${secretMeta.apiKeyMasked}` : '未配置 Key')
                ),
                e('input', {
                  className: 'gmm-in',
                  placeholder: '节点地址（逗号分隔主备）',
                  value: form.extractorBaseURLs,
                  onChange: (ev) => setForm({ ...form, extractorBaseURLs: ev.target.value }),
                }),
                e('div', { className: 'gmm-grid2' },
                  e('input', { className: 'gmm-in', placeholder: '模型名，如 gemini-3.5-flash-lite', value: form.extractorModel, onChange: (ev) => setForm({ ...form, extractorModel: ev.target.value }) }),
                  e('input', { className: 'gmm-in', type: 'password', placeholder: secretMeta.hasApiKey ? '留空保持已有 Key 不变' : 'API Key', value: form.extractorApiKey, onChange: (ev) => setForm({ ...form, extractorApiKey: ev.target.value }) })
                ),
                e('div', { className: 'gmm-row' },
                  e('button', { type: 'button', className: 'gmm-sm-btn', disabled: probeBusy, onClick: runProbeEndpoint }, probeBusy ? '探测中...' : '测试节点并拉取模型'),
                  probeRes?.models?.length
                    ? e('select', { className: 'gmm-sel', style: { height: 24, fontSize: 11 }, value: form.extractorModel, onChange: (ev) => setForm({ ...form, extractorModel: ev.target.value }) },
                        probeRes.models.map((mid) => e('option', { key: mid, value: mid }, mid))
                      )
                    : null
                ),
                probeRes
                  ? e('div', { className: `gmm-banner ${probeRes.ok ? 'ok' : 'err'}` },
                      probeRes.ok ? `✓ 主连 ${probeRes.activeOrigin}，可用 ${probeRes.models?.length || 0} 个模型` : `✕ ${probeRes.error || '连接失败'}`
                    )
                  : null
              )
            : null,
          form.extractorMode === 'custom'
            ? e('div', { className: 'gmm-grid2' },
                e('input', { className: 'gmm-in', placeholder: 'Provider（如 gemini）', value: form.extractorProvider, onChange: (ev) => setForm({ ...form, extractorProvider: ev.target.value }) }),
                e('input', { className: 'gmm-in', placeholder: 'Model（如 gemini-3.5-flash-lite）', value: form.extractorModel, onChange: (ev) => setForm({ ...form, extractorModel: ev.target.value }) })
              )
            : null,
          e('div', { className: 'gmm-col' },
            e('label', { className: 'gmm-lbl' }, '排除的 Provider（逗号分隔）'),
            e('input', { className: 'gmm-in', value: form.excludeProviders, onChange: (ev) => setForm({ ...form, excludeProviders: ev.target.value }) })
          ),
          e('div', { className: 'gmm-grid2' },
            e('div', { className: 'gmm-col' },
              e('label', { className: 'gmm-lbl' }, '核心档案上限'),
              e('input', { className: 'gmm-in', type: 'number', min: 0, max: 20, value: form.maxPinnedInSystem, onChange: (ev) => setForm({ ...form, maxPinnedInSystem: ev.target.value }) })
            ),
            e('div', { className: 'gmm-col' },
              e('label', { className: 'gmm-lbl' }, '每轮最多召回条数'),
              e('input', { className: 'gmm-in', type: 'number', min: 1, max: 20, value: form.maxRecallItems, onChange: (ev) => setForm({ ...form, maxRecallItems: ev.target.value }) })
            )
          ),
          e('div', { className: 'gmm-col', style: { gap: 6, padding: 8, borderRadius: 8, background: 'rgba(139,92,246,.05)', border: '1px solid rgba(139,92,246,.18)' } },
            e('div', { className: 'gmm-lbl', style: { fontWeight: 600, opacity: 1 } }, '🌫️ 艾宾浩斯遗忘曲线淘汰'),
            chk('ebbinghausEnabled', '启用艾宾浩斯自动淘汰（保持率跌破阈值自动移入遗忘箱）'),
            chk('ebbinghausProtectPinned', '置顶核心档案永久免疫自动遗忘'),
            e('div', { className: 'gmm-grid2' },
              e('div', { className: 'gmm-col' },
                e('label', { className: 'gmm-lbl' }, '遗忘阈值 (%)，默认 15'),
                e('input', { className: 'gmm-in', type: 'number', min: 5, max: 50, value: form.ebbinghausThresholdPct, onChange: (ev) => setForm({ ...form, ebbinghausThresholdPct: ev.target.value }) })
              ),
              e('div', { className: 'gmm-col' },
                e('label', { className: 'gmm-lbl' }, '记忆持久倍率 (0.2~5)'),
                e('input', { className: 'gmm-in', type: 'number', step: '0.1', min: 0.2, max: 5, value: form.ebbinghausDecayScale, onChange: (ev) => setForm({ ...form, ebbinghausDecayScale: ev.target.value }) })
              )
            )
          ),
          e('button', { type: 'button', className: 'gmm-act pri', onClick: save }, '保存设置'),
          saveMsg ? e('div', { className: `gmm-banner ${saveMsg.ok ? 'ok' : 'err'}` }, saveMsg.text) : null
        ),

        e('div', { className: 'gmm-card' },
          e('div', { className: 'gmm-card-title' }, 'Gemini / GPT 路由过滤测试器'),
          e('div', { className: 'gmm-grid2' },
            e('input', { className: 'gmm-in', placeholder: 'Provider', value: testProvider, onChange: (ev) => setTestProvider(ev.target.value) }),
            e('input', { className: 'gmm-in', placeholder: 'Model', value: testModel, onChange: (ev) => setTestModel(ev.target.value) })
          ),
          e('button', { type: 'button', className: 'gmm-act', onClick: runRouteTest }, '测试是否命中'),
          testRes ? e('div', { className: `gmm-banner ${testRes.matched ? 'ok' : 'err'}` }, `${testRes.matched ? '✓ 命中生效：' : '✕ 安全跳过：'}${testRes.reason}`) : null
        )
      );
    }

    function MainPanel() {
      const s = useStore();
      if (!s.open) return null;
      const enabled = s.state?.prefs?.enabled !== false;

      return e('div', { className: 'gmm-panel', role: 'dialog', 'aria-label': 'Gemini / GPT 多记忆库管理面板' },
        e('div', { className: 'gmm-hdr' },
          e('div', { className: 'gmm-title' },
            e(SparkIcon, { size: 15 }),
            e('span', null, 'Gemini / GPT 多记忆库'),
            e('span', { className: 'gmm-kbd' }, 'Alt+M')
          ),
          e('div', { className: 'gmm-row' },
            e('span', { className: `gmm-badge ${enabled ? 'ok' : 'warn'}` }, enabled ? '隔离生效中' : '已暂停'),
            e('button', { type: 'button', className: 'gmm-x', title: '关闭 (Esc)', onClick: () => setOpen(false) }, '×')
          )
        ),
        e(SessionLockBar, { s }),
        e('div', { className: 'gmm-tabs' },
          [
            ['memories', `记忆条目 (${s.memories?.length || 0})`],
            ['vaults', `库与备份 (${s.state?.vaults?.length || 0})`],
            ['activity', '动态'],
            ['settings', '设置'],
          ].map(([id, label]) => e('button', {
            key: id,
            type: 'button',
            className: `gmm-tab${s.tab === id ? ' on' : ''}`,
            onClick: () => patchStore({ tab: id }),
          }, label))
        ),
        e('div', { className: 'gmm-body' },
          s.tab === 'memories' ? e(MemoriesTab, { s })
            : s.tab === 'vaults' ? e(VaultsAndBackupsTab, { s })
              : s.tab === 'activity' ? e(ActivityTab, { s })
                : e(SettingsTab, { s })
        )
      );
    }

    const name = 'gemini-memory';
    const inject = ['slots'];
    function apply(ctx) {
      ctx.effect(() => installCss());
      ctx.effect(() => startSse());
      ctx.slots.inject('conversation.input.dock', () =>
        ctx.slots.register(
          {
            name: 'conversation.input.dock',
            id: 'gemini-memory-new-session-dock',
            order: 20,
            inject: (sessionId) => ({ activeSessionId: sessionId }),
          },
          NewSessionVaultDock
        )
      );
      ctx.slots.inject('conversation.session.header.actions', () =>
        ctx.slots.register(
          {
            name: 'conversation.session.header.actions',
            id: 'gemini-memory-header',
            order: 43,
            inject: (sessionId) => ({ activeSessionId: sessionId }),
          },
          HeaderButton
        )
      );
      ctx.slots.inject('sidebar.footer.action', () =>
        ctx.slots.register({ name: 'sidebar.footer.action', id: 'gemini-memory-sidebar', order: 43 }, SidebarButton)
      );
      ctx.slots.inject('shell.overlay', () =>
        ctx.slots.register({ name: 'shell.overlay', id: 'gemini-memory-panel', order: 95 }, MainPanel)
      );
      ctx.effect(() => {
        const onKey = (ev) => {
          if (ev.key === 'Escape' && store.open) setOpen(false);
          else if (ev.altKey && (ev.key === 'm' || ev.key === 'M')) {
            ev.preventDefault();
            setOpen(!store.open);
          }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
      });
    }

    return { name, inject, apply };
  },
});
