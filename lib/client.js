window.__ModuleLoader__.load({
  id: 'dsh-gemini-memory',
  factory: (require) => {
    const React = require('react');
    const { useEffect, useState, useSyncExternalStore } = React;
    const e = React.createElement;

    const API = '/gemini-memory';
    const STYLE_ID = 'dsh-gemini-memory-css';

    const CAT_LIST = [
      { id: 'all', label: '全部' },
      { id: 'identity', label: '称呼身份' },
      { id: 'promise', label: '约定默契' },
      { id: 'preference', label: '喜好雷区' },
      { id: 'emotion', label: '情绪近况' },
      { id: 'moment', label: '共同经历' },
      { id: 'life', label: '生活日常' },
    ];

    const CAT_SHORT = {
      identity: '身份',
      promise: '约定',
      preference: '喜好',
      emotion: '情绪',
      moment: '经历',
      life: '日常',
    };

    const CSS = `
.gmm-btn{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 9px;border-radius:7px;border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.22));background:transparent;color:var(--dsw-alias-label-primary,inherit);font-size:12px;font-weight:500;cursor:pointer;transition:background .15s,border-color .15s;white-space:nowrap}
.gmm-btn:hover{background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.12))}
.gmm-btn.active{border-color:#8b5cf6;color:#8b5cf6;background:rgba(139,92,246,.1)}
.gmm-sidebar-btn{width:100%;justify-content:space-between;height:34px;padding:0 10px;border:none;border-radius:8px}
.gmm-dot{width:7px;height:7px;border-radius:50%;background:#a855f7;flex-shrink:0}
.gmm-dot.off{background:#6b7280}
.gmm-panel{position:fixed;top:52px;right:16px;width:440px;max-width:calc(100vw - 24px);max-height:calc(100vh - 68px);display:flex;flex-direction:column;border-radius:12px;border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.24));background:var(--dsw-specific-menu,var(--dsw-alias-bg-layer-1,#1b1d21));color:var(--dsw-alias-label-primary,#e5e7eb);box-shadow:0 16px 44px rgba(0,0,0,.36);z-index:1210;overflow:hidden;font-family:inherit;font-size:12.5px;line-height:1.45}
.gmm-hdr{display:flex;align-items:center;justify-content:space-between;padding:11px 14px;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.2));background:var(--dsw-alias-bg-layer-2,rgba(139,92,246,.07))}
.gmm-title{display:flex;align-items:center;gap:7px;font-weight:600;font-size:13.5px}
.gmm-kbd{font-size:10px;padding:1px 5px;border-radius:4px;border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.28));opacity:.65}
.gmm-x{width:26px;height:26px;border-radius:6px;border:none;background:transparent;color:inherit;cursor:pointer;font-size:16px;line-height:1;opacity:.72}
.gmm-x:hover{background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.14));opacity:1}
.gmm-tabs{display:flex;gap:4px;padding:7px 10px;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.18))}
.gmm-tab{flex:1;padding:6px 8px;border-radius:7px;border:none;background:transparent;color:inherit;opacity:.72;font-size:12px;font-weight:500;cursor:pointer;transition:all .15s}
.gmm-tab:hover{opacity:1;background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.1))}
.gmm-tab.on{opacity:1;background:rgba(139,92,246,.16);color:#a78bfa;font-weight:600}
.gmm-body{flex:1;overflow-y:auto;padding:12px 14px;display:flex;flex-direction:column;gap:10px}
.gmm-card{padding:10px 11px;border-radius:9px;border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.2));background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.06));display:flex;flex-direction:column;gap:7px}
.gmm-card-title{font-weight:600;font-size:12px;display:flex;align-items:center;justify-content:space-between;gap:6px}
.gmm-row{display:flex;align-items:center;gap:6px}
.gmm-col{display:flex;flex-direction:column;gap:4px}
.gmm-lbl{font-size:11.5px;opacity:.76}
.gmm-in,.gmm-sel,.gmm-ta{width:100%;box-sizing:border-box;padding:6px 9px;border-radius:7px;border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.26));background:var(--dsw-alias-bg-layer-1,rgba(0,0,0,.15));color:var(--dsw-alias-label-primary,inherit);font-size:12px;outline:none;font-family:inherit}
.gmm-in,.gmm-sel{height:31px;padding:0 9px}
.gmm-ta{min-height:58px;resize:vertical}
.gmm-in:focus,.gmm-sel:focus,.gmm-ta:focus{border-color:#8b5cf6}
.gmm-chk{display:flex;align-items:center;gap:6px;font-size:12px;cursor:pointer;user-select:none}
.gmm-chk input{margin:0;accent-color:#8b5cf6}
.gmm-chips{display:flex;flex-wrap:wrap;gap:5px}
.gmm-chip{padding:3px 8px;border-radius:999px;border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.24));background:transparent;color:inherit;font-size:11px;cursor:pointer;opacity:.78;transition:all .15s}
.gmm-chip:hover{opacity:1}
.gmm-chip.on{opacity:1;border-color:#8b5cf6;background:rgba(139,92,246,.16);color:#a78bfa;font-weight:600}
.gmm-act{height:32px;padding:0 12px;border-radius:8px;border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.26));background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.12));color:inherit;font-size:12px;font-weight:500;cursor:pointer}
.gmm-act:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.22))}
.gmm-act.pri{border-color:#8b5cf6;background:#8b5cf6;color:#fff}
.gmm-act.pri:hover:not(:disabled){background:#7c3aed}
.gmm-act:disabled{opacity:.5;cursor:not-allowed}
.gmm-sm-btn{height:24px;padding:0 7px;border-radius:6px;border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.24));background:transparent;color:inherit;font-size:11px;cursor:pointer}
.gmm-sm-btn:hover{background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.16))}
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
      state: {
        prefs: {
          enabled: true,
          autoInject: true,
          autoExtract: true,
          skipSubagents: true,
          excludeChatProxy: true,
          excludeProviders: ['gemini-at-chat'],
          includeProviders: [],
          modelPatterns: ['gemini'],
          maxPinnedInSystem: 8,
          maxRecallItems: 6,
          extractorMode: 'auto',
          extractorProvider: '',
          extractorModel: '',
          companionStyle: 'warm',
        },
        counts: { total: 0, archived: 0, pinned: 0, byCategory: {} },
        stats: { recalledTurns: 0, extractedTurns: 0, skippedNonGeminiCount: 0, lastRouteSeen: null },
      },
      memories: [],
      activity: [],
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

    async function refreshState() {
      try {
        const data = await apiFetch('/state');
        if (data?.ok) {
          patchStore({
            loaded: true,
            state: data.state || store.state,
            memories: Array.isArray(data.memories) ? data.memories : store.memories,
            activity: Array.isArray(data.activity) ? data.activity : store.activity,
          });
        }
      } catch { /* ignore */ }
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
              patchStore({ state: nextState, loaded: true });
            } catch { /* ignore */ }
          });
          es.addEventListener('memories', (ev) => {
            try {
              const payload = JSON.parse(ev.data);
              if (Array.isArray(payload?.items)) {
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
            if (!closed) {
              timer = setTimeout(connect, 4000);
            }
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

    function HeaderButton() {
      const s = useStore();
      const enabled = s.state?.prefs?.enabled !== false;
      const total = s.state?.counts?.total || 0;
      return e('button', {
        type: 'button',
        className: `gmm-btn${s.open ? ' active' : ''}`,
        title: 'Gemini 专属陪伴记忆 (Alt+M)',
        onClick: () => setOpen(!s.open),
      },
        e('span', { className: `gmm-dot${enabled ? '' : ' off'}` }),
        e(SparkIcon, { size: 13 }),
        e('span', null, `Gemini 记忆${total > 0 ? ` (${total})` : ''}`)
      );
    }

    function SidebarButton() {
      const s = useStore();
      const enabled = s.state?.prefs?.enabled !== false;
      const total = s.state?.counts?.total || 0;
      return e('button', {
        type: 'button',
        className: `gmm-btn gmm-sidebar-btn${s.open ? ' active' : ''}`,
        onClick: () => setOpen(!s.open),
      },
        e('span', { className: 'gmm-row' },
          e('span', { className: `gmm-dot${enabled ? '' : ' off'}` }),
          e(SparkIcon, { size: 14 }),
          e('span', null, 'Gemini 陪伴记忆')
        ),
        e('span', { className: 'gmm-badge gem' }, `${total} 条`)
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

    function MemoriesTab({ s }) {
      const [q, setQ] = useState('');
      const [cat, setCat] = useState('all');
      const [adding, setAdding] = useState(false);
      const [draft, setDraft] = useState({ content: '', category: 'preference', tags: '', importance: 4, pinned: false });
      const [editId, setEditId] = useState(null);
      const [editForm, setEditForm] = useState({ content: '', category: 'preference', tags: '', importance: 4, pinned: false });
      const [msg, setMsg] = useState(null);

      const list = (s.memories || []).filter((m) => {
        if (m.archived) return false;
        if (cat !== 'all' && m.category !== cat) return false;
        if (q.trim()) {
          const hay = `${m.content} ${(m.tags || []).join(' ')}`.toLowerCase();
          if (!hay.includes(q.trim().toLowerCase())) return false;
        }
        return true;
      });

      async function handleAdd() {
        if (!draft.content.trim()) return;
        const res = await apiFetch('/memories', {
          method: 'POST',
          body: JSON.stringify({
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
          setMsg({ ok: true, text: '已写入 Gemini 陪伴记忆' });
          refreshState();
        } else {
          setMsg({ ok: false, text: res?.error || '添加失败' });
        }
      }

      async function handleTogglePin(m) {
        await apiFetch('/memories/update', {
          method: 'PUT',
          body: JSON.stringify({ id: m.id, pinned: !m.pinned }),
        });
        refreshState();
      }

      async function handleDelete(m) {
        await apiFetch('/memories/delete', {
          method: 'POST',
          body: JSON.stringify({ id: m.id }),
        });
        refreshState();
      }

      async function handleSaveEdit() {
        if (!editId || !editForm.content.trim()) return;
        const res = await apiFetch('/memories/update', {
          method: 'PUT',
          body: JSON.stringify({
            id: editId,
            content: editForm.content.trim(),
            category: editForm.category,
            tags: editForm.tags,
            importance: Number(editForm.importance) || 3,
            pinned: Boolean(editForm.pinned),
          }),
        });
        if (res?.ok) {
          setEditId(null);
          refreshState();
        }
      }

      return e(React.Fragment, null,
        e('div', { className: 'gmm-row' },
          e('input', {
            className: 'gmm-in',
            placeholder: '搜索记忆内容或标签...',
            value: q,
            onChange: (ev) => setQ(ev.target.value),
          }),
          e('button', {
            type: 'button',
            className: 'gmm-act pri',
            style: { flexShrink: 0 },
            onClick: () => { setAdding(!adding); setMsg(null); },
          }, adding ? '取消' : '+ 记一条')
        ),

        e('div', { className: 'gmm-chips' },
          CAT_LIST.map((c) => e('button', {
            key: c.id,
            type: 'button',
            className: `gmm-chip${cat === c.id ? ' on' : ''}`,
            onClick: () => setCat(c.id),
          }, c.label))
        ),

        msg ? e('div', { className: `gmm-banner ${msg.ok ? 'ok' : 'err'}` }, msg.text) : null,

        adding ? e('div', { className: 'gmm-card' },
          e('div', { className: 'gmm-card-title' }, '手动添加一条陪伴记忆'),
          e('textarea', {
            className: 'gmm-ta',
            placeholder: '例如：用户希望被称为小鲸，晚上写代码时喜欢温柔一点的鼓励',
            value: draft.content,
            onChange: (ev) => setDraft({ ...draft, content: ev.target.value }),
          }),
          e('div', { className: 'gmm-grid2' },
            e('select', {
              className: 'gmm-sel',
              value: draft.category,
              onChange: (ev) => setDraft({ ...draft, category: ev.target.value }),
            }, CAT_LIST.filter((c) => c.id !== 'all').map((c) => e('option', { key: c.id, value: c.id }, c.label))),
            e('input', {
              className: 'gmm-in',
              placeholder: '标签（逗号分隔）',
              value: draft.tags,
              onChange: (ev) => setDraft({ ...draft, tags: ev.target.value }),
            })
          ),
          e('div', { className: 'gmm-row', style: { justifyContent: 'space-between' } },
            e('label', { className: 'gmm-chk' },
              e('input', {
                type: 'checkbox',
                checked: draft.pinned,
                onChange: (ev) => setDraft({ ...draft, pinned: ev.target.checked }),
              }),
              '置顶到核心档案（每次对话始终记住）'
            ),
            e('button', { type: 'button', className: 'gmm-act pri', onClick: handleAdd }, '保存')
          )
        ) : null,

        list.length === 0
          ? e('div', { className: 'gmm-card', style: { alignItems: 'center', padding: '18px 12px', textAlign: 'center' } },
              e('div', { style: { fontWeight: 600 } }, '还没有匹配的陪伴记忆'),
              e('div', { className: 'gmm-muted' }, '正常和原生 Gemini 聊天，它会在后台悄悄记住你的称呼、喜好、心情和约定。')
            )
          : list.map((m) => editId === m.id
              ? e('div', { key: m.id, className: 'gmm-card' },
                  e('textarea', {
                    className: 'gmm-ta',
                    value: editForm.content,
                    onChange: (ev) => setEditForm({ ...editForm, content: ev.target.value }),
                  }),
                  e('div', { className: 'gmm-grid2' },
                    e('select', {
                      className: 'gmm-sel',
                      value: editForm.category,
                      onChange: (ev) => setEditForm({ ...editForm, category: ev.target.value }),
                    }, CAT_LIST.filter((c) => c.id !== 'all').map((c) => e('option', { key: c.id, value: c.id }, c.label))),
                    e('input', {
                      className: 'gmm-in',
                      value: editForm.tags,
                      placeholder: '标签',
                      onChange: (ev) => setEditForm({ ...editForm, tags: ev.target.value }),
                    })
                  ),
                  e('div', { className: 'gmm-row', style: { justifyContent: 'space-between' } },
                    e('label', { className: 'gmm-chk' },
                      e('input', {
                        type: 'checkbox',
                        checked: editForm.pinned,
                        onChange: (ev) => setEditForm({ ...editForm, pinned: ev.target.checked }),
                      }),
                      '置顶'
                    ),
                    e('div', { className: 'gmm-row' },
                      e('button', { type: 'button', className: 'gmm-sm-btn', onClick: () => setEditId(null) }, '取消'),
                      e('button', { type: 'button', className: 'gmm-sm-btn', onClick: handleSaveEdit }, '保存')
                    )
                  )
                )
              : e('div', { key: m.id, className: `gmm-mem${m.pinned ? ' pinned' : ''}` },
                  e('div', { className: 'gmm-row', style: { justifyContent: 'space-between' } },
                    e('div', { className: 'gmm-row' },
                      e('span', { className: 'gmm-badge gem' }, CAT_SHORT[m.category] || '记忆'),
                      m.pinned ? e('span', { className: 'gmm-badge ok' }, '★ 核心置顶') : null,
                      e('span', { className: 'gmm-muted' }, `${'★'.repeat(Math.max(1, Math.min(5, m.importance || 3)))}`)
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
                  e('div', { className: 'gmm-row', style: { justifyContent: 'space-between', flexWrap: 'wrap' } },
                    e('div', { className: 'gmm-row', style: { flexWrap: 'wrap' } },
                      (m.tags || []).map((t) => e('span', { key: t, className: 'gmm-badge' }, `#${t}`))
                    ),
                    e('span', { className: 'gmm-muted' }, `召回 ${m.recallCount || 0} 次 · ${formatTime(m.updatedAt)}`)
                  )
                )
            )
      );
    }

    function ActivityTab({ s }) {
      const stats = s.state?.stats || {};
      const act = s.activity || [];
      return e(React.Fragment, null,
        e('div', { className: 'gmm-card' },
          e('div', { className: 'gmm-card-title' },
            e('span', null, '隔离与运行统计'),
            e('span', { className: 'gmm-badge gem' }, '仅原生 Gemini')
          ),
          e('div', { className: 'gmm-grid2' },
            e('div', null, e('div', { className: 'gmm-muted' }, '自动召回回合'), e('div', { style: { fontWeight: 600, fontSize: 15 } }, stats.recalledTurns || 0)),
            e('div', null, e('div', { className: 'gmm-muted' }, '后台提炼回合'), e('div', { style: { fontWeight: 600, fontSize: 15 } }, stats.extractedTurns || 0)),
            e('div', null, e('div', { className: 'gmm-muted' }, '安全跳过非目标模型'), e('div', { style: { fontWeight: 600, fontSize: 15 } }, stats.skippedNonGeminiCount || 0)),
            e('div', null, e('div', { className: 'gmm-muted' }, '核心置顶 / 总记忆'), e('div', { style: { fontWeight: 600, fontSize: 15 } }, `${s.state?.counts?.pinned || 0} / ${s.state?.counts?.total || 0}`))
          ),
          stats.lastRouteSeen
            ? e('div', { className: 'gmm-muted gmm-mono' },
                `最近路由：${stats.lastRouteSeen.provider || '-'} / ${stats.lastRouteSeen.model || '-'} → ${stats.lastRouteSeen.matched ? '✓ 生效' : '✕ 跳过'}`
              )
            : null
        ),

        act.length === 0
          ? e('div', { className: 'gmm-card' }, e('div', { className: 'gmm-muted' }, '暂无自动召回或提炼动态。切到原生 Gemini 聊一句试试吧。'))
          : act.map((item) => e('div', { key: item.id, className: 'gmm-mem' },
              e('div', { className: 'gmm-row', style: { justifyContent: 'space-between' } },
                e('span', { className: `gmm-badge ${item.kind === 'extract' ? 'ok' : item.kind === 'recall' ? 'gem' : ''}` },
                  item.kind === 'extract' ? '自动提炼' : item.kind === 'recall' ? '自动召回' : '手动操作'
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
        excludeChatProxy: p.excludeChatProxy !== false,
        skipSubagents: p.skipSubagents !== false,
        companionStyle: p.companionStyle || 'warm',
        extractorMode: p.extractorMode || 'auto',
        extractorProvider: p.extractorProvider || '',
        extractorModel: p.extractorModel || '',
        extractorBaseURLs: (p.extractorBaseURLs || []).join(', '),
        extractorApiKey: '',
        excludeProviders: (p.excludeProviders || ['gemini-at-chat']).join(', '),
        includeProviders: (p.includeProviders || []).join(', '),
        modelPatterns: (p.modelPatterns || ['gemini']).join(', '),
        maxRecallItems: p.maxRecallItems || 6,
        maxPinnedInSystem: p.maxPinnedInSystem || 8,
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
          excludeChatProxy: p.excludeChatProxy !== false,
          skipSubagents: p.skipSubagents !== false,
          companionStyle: p.companionStyle || 'warm',
          extractorMode: p.extractorMode || 'auto',
          extractorProvider: p.extractorProvider || '',
          extractorModel: p.extractorModel || '',
          extractorBaseURLs: (p.extractorBaseURLs || []).join(', '),
          extractorApiKey: prev.extractorApiKey || '',
          excludeProviders: (p.excludeProviders || ['gemini-at-chat']).join(', '),
          includeProviders: (p.includeProviders || []).join(', '),
          modelPatterns: (p.modelPatterns || ['gemini']).join(', '),
          maxRecallItems: p.maxRecallItems || 6,
          maxPinnedInSystem: p.maxPinnedInSystem || 8,
        }));
      }, [s.state?.prefs]);

      async function save() {
        setSaveMsg(null);
        const payload = {
          ...form,
          maxRecallItems: Number(form.maxRecallItems) || 6,
          maxPinnedInSystem: Number(form.maxPinnedInSystem) || 8,
        };
        if (!payload.extractorApiKey || !payload.extractorApiKey.trim()) {
          delete payload.extractorApiKey;
        }
        const res = await apiFetch('/prefs', {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        if (res?.ok) {
          setForm((prev) => ({ ...prev, extractorApiKey: '' }));
        }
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

      async function handleExport() {
        const data = await apiFetch('/memories/export');
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `gemini-companion-memories-${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }

      const chk = (key, label) => e('label', { className: 'gmm-chk' },
        e('input', {
          type: 'checkbox',
          checked: Boolean(form[key]),
          onChange: (ev) => setForm({ ...form, [key]: ev.target.checked }),
        }),
        label
      );

      return e(React.Fragment, null,
        e('div', { className: 'gmm-card' },
          e('div', { className: 'gmm-card-title' }, '陪伴记忆总控'),
          chk('enabled', '启用 Gemini 陪伴记忆'),
          chk('autoInject', '对话前自动检索并注入陪伴记忆'),
          chk('autoExtract', '对话后后台全自动静默提炼新记忆'),
          chk('excludeChatProxy', '自动排除纯聊天代理（含 gemini-at-chat / *-chat）'),
          chk('skipSubagents', '跳过子代理会话，不污染个人记忆'),
          e('div', { className: 'gmm-grid2' },
            e('div', { className: 'gmm-col' },
              e('label', { className: 'gmm-lbl' }, '陪伴语气风格'),
              e('select', {
                className: 'gmm-sel',
                value: form.companionStyle,
                onChange: (ev) => setForm({ ...form, companionStyle: ev.target.value }),
              },
                e('option', { value: 'warm' }, '温暖知心 (warm)'),
                e('option', { value: 'gentle' }, '柔和共情 (gentle)'),
                e('option', { value: 'playful' }, '轻松俏皮 (playful)')
              )
            ),
            e('div', { className: 'gmm-col' },
              e('label', { className: 'gmm-lbl' }, '后台提炼方式'),
              e('select', {
                className: 'gmm-sel',
                value: form.extractorMode,
                onChange: (ev) => setForm({ ...form, extractorMode: ev.target.value }),
              },
                e('option', { value: 'endpoint' }, '独立小模型节点（推荐）'),
                e('option', { value: 'auto' }, '自动复用当前原生 Gemini'),
                e('option', { value: 'custom' }, '指定 DSH 已有 Provider/Model'),
                e('option', { value: 'heuristic' }, '仅本地规则提炼（零 API 消耗）')
              )
            )
          ),
          form.extractorMode === 'endpoint'
            ? e('div', { className: 'gmm-col', style: { gap: 6, padding: '8px', borderRadius: 8, background: 'rgba(139,92,246,.07)', border: '1px solid rgba(139,92,246,.22)' } },
                e('div', { className: 'gmm-row', style: { justifyContent: 'space-between' } },
                  e('span', { className: 'gmm-lbl', style: { fontWeight: 600, opacity: 1 } }, '独立小模型节点配置（支持主备容灾）'),
                  e('span', { className: `gmm-badge ${secretMeta.hasApiKey ? 'ok' : 'warn'}` }, secretMeta.hasApiKey ? `Key: ${secretMeta.apiKeyMasked}` : '未配置 Key')
                ),
                e('input', {
                  className: 'gmm-in',
                  placeholder: '节点地址（逗号分隔主备），如 https://api.relaycore.cn, https://api-us.relaycore.cn',
                  value: form.extractorBaseURLs,
                  onChange: (ev) => setForm({ ...form, extractorBaseURLs: ev.target.value }),
                }),
                e('div', { className: 'gmm-grid2' },
                  e('input', {
                    className: 'gmm-in',
                    placeholder: '小模型名，如 gemini-3.5-flash-lite',
                    value: form.extractorModel,
                    onChange: (ev) => setForm({ ...form, extractorModel: ev.target.value }),
                  }),
                  e('input', {
                    className: 'gmm-in',
                    type: 'password',
                    placeholder: secretMeta.hasApiKey ? '留空保持已有 Key 不变' : '填入 API Key (sk-...)',
                    value: form.extractorApiKey,
                    onChange: (ev) => setForm({ ...form, extractorApiKey: ev.target.value }),
                  })
                ),
                e('div', { className: 'gmm-row' },
                  e('button', { type: 'button', className: 'gmm-sm-btn', disabled: probeBusy, onClick: runProbeEndpoint }, probeBusy ? '探测中...' : '测试节点并拉取模型'),
                  probeRes?.models?.length
                    ? e('select', {
                        className: 'gmm-sel',
                        style: { height: 24, fontSize: 11 },
                        value: form.extractorModel,
                        onChange: (ev) => setForm({ ...form, extractorModel: ev.target.value }),
                      }, probeRes.models.map((mid) => e('option', { key: mid, value: mid }, mid)))
                    : null
                ),
                probeRes
                  ? e('div', { className: `gmm-banner ${probeRes.ok ? 'ok' : 'err'}` },
                      probeRes.ok
                        ? `✓ 主连 ${probeRes.activeOrigin}，可用 ${probeRes.models?.length || 0} 个模型`
                        : `✕ ${probeRes.error || '连接失败'}`
                    )
                  : null
              )
            : null,
          form.extractorMode === 'custom'
            ? e('div', { className: 'gmm-grid2' },
                e('input', { className: 'gmm-in', placeholder: '提炼 Provider（如 gemini）', value: form.extractorProvider, onChange: (ev) => setForm({ ...form, extractorProvider: ev.target.value }) }),
                e('input', { className: 'gmm-in', placeholder: '提炼 Model（如 gemini-3.5-flash-lite）', value: form.extractorModel, onChange: (ev) => setForm({ ...form, extractorModel: ev.target.value }) })
              )
            : null,
          e('div', { className: 'gmm-col' },
            e('label', { className: 'gmm-lbl' }, '排除的 Provider（逗号分隔）'),
            e('input', { className: 'gmm-in', value: form.excludeProviders, onChange: (ev) => setForm({ ...form, excludeProviders: ev.target.value }) })
          ),
          e('div', { className: 'gmm-col' },
            e('label', { className: 'gmm-lbl' }, '仅允许的 Provider 白名单（留空 = 所有非排除的原生 Gemini）'),
            e('input', { className: 'gmm-in', placeholder: '留空，或填 gemini, gemini-rc, gemini-at', value: form.includeProviders, onChange: (ev) => setForm({ ...form, includeProviders: ev.target.value }) })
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
          e('div', { className: 'gmm-row' },
            e('button', { type: 'button', className: 'gmm-act pri', style: { flex: 1 }, onClick: save }, '保存设置'),
            e('button', { type: 'button', className: 'gmm-act', onClick: handleExport }, '导出 JSON')
          ),
          saveMsg ? e('div', { className: `gmm-banner ${saveMsg.ok ? 'ok' : 'err'}` }, saveMsg.text) : null
        ),

        e('div', { className: 'gmm-card' },
          e('div', { className: 'gmm-card-title' }, '原生 Gemini 路由过滤测试器'),
          e('div', { className: 'gmm-grid2' },
            e('input', { className: 'gmm-in', placeholder: 'Provider（如 gemini-at-chat）', value: testProvider, onChange: (ev) => setTestProvider(ev.target.value) }),
            e('input', { className: 'gmm-in', placeholder: 'Model（如 gemini-4-neon）', value: testModel, onChange: (ev) => setTestModel(ev.target.value) })
          ),
          e('button', { type: 'button', className: 'gmm-act', onClick: runRouteTest }, '测试是否命中'),
          testRes
            ? e('div', { className: `gmm-banner ${testRes.matched ? 'ok' : 'err'}` },
                `${testRes.matched ? '✓ 命中生效：' : '✕ 安全跳过：'}${testRes.reason}`
              )
            : null
        )
      );
    }

    function MainPanel() {
      const s = useStore();
      if (!s.open) return null;
      const enabled = s.state?.prefs?.enabled !== false;

      return e('div', { className: 'gmm-panel', role: 'dialog', 'aria-label': 'Gemini 陪伴记忆面板' },
        e('div', { className: 'gmm-hdr' },
          e('div', { className: 'gmm-title' },
            e(SparkIcon, { size: 15 }),
            e('span', null, 'Gemini 陪伴记忆'),
            e('span', { className: 'gmm-kbd' }, 'Alt+M')
          ),
          e('div', { className: 'gmm-row' },
            e('span', { className: `gmm-badge ${enabled ? 'ok' : 'warn'}` }, enabled ? '原生 Gemini 生效中' : '已暂停'),
            e('button', { type: 'button', className: 'gmm-x', title: '关闭 (Esc)', onClick: () => setOpen(false) }, '×')
          )
        ),
        e('div', { className: 'gmm-tabs' },
          [
            ['memories', `陪伴记忆 (${s.state?.counts?.total || 0})`],
            ['activity', '自动动态'],
            ['settings', '过滤与设置'],
          ].map(([id, label]) => e('button', {
            key: id,
            type: 'button',
            className: `gmm-tab${s.tab === id ? ' on' : ''}`,
            onClick: () => patchStore({ tab: id }),
          }, label))
        ),
        e('div', { className: 'gmm-body' },
          s.tab === 'memories' ? e(MemoriesTab, { s })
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
      ctx.slots.inject('conversation.session.header.actions', () =>
        ctx.slots.register({ name: 'conversation.session.header.actions', id: 'gemini-memory-header', order: 43 }, HeaderButton)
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
