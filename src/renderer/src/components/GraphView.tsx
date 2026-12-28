import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { GraphData } from '@shared/api';
import { layoutGraph } from '@shared/graphLayout';
import { useApp } from '../state/app';
import { shownVaults, useSystems } from '../state/systems';
import { PageEditor } from './PageEditor';
import styles from './Graph.module.css';

type Box = { x: number; y: number; w: number; h: number };

/*
 * The graph: every page as a dot, every [[link]] as a line, maps as squares joined to
 * the pages on them. Worked out from the files, never stored. Tap a dot to read its
 * page beside the graph; its neighbours light up.
 */
export function GraphPage(props: { active: boolean }) {
  const vaults = useApp((s) => s.vaults);
  const view = useApp((s) => s.prefs.vaultView);
  const notify = useApp((s) => s.notify);
  const byVault = useSystems((s) => s.byVault);
  const shown = shownVaults(vaults, view);
  const [vaultId, setVaultId] = useState('');
  const vault = shown.find((v) => v.id === vaultId) ?? shown[0];
  const [data, setData] = useState<GraphData | null>(null);
  const [showMaps, setShowMaps] = useState(true);
  const [showMissing, setShowMissing] = useState(false);
  const [filter, setFilter] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [box, setBox] = useState<Box>({ x: -400, y: -300, w: 800, h: 600 });
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<{ x: number; y: number; box: Box } | null>(null);

  const load = useCallback(async () => {
    if (!vault) return setData(null);
    setData(await window.matNotes.systems.graph(vault.id));
  }, [vault?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (props.active) void load();
  }, [props.active, load, byVault]);

  /* what is drawn, and where */
  const nodes = useMemo(() => (data?.nodes ?? []).filter((n) => (n.kind !== 'map' || showMaps) && (n.kind !== 'missing' || showMissing)), [data, showMaps, showMissing]);
  const ids = useMemo(() => new Set(nodes.map((n) => n.id)), [nodes]);
  const links = useMemo(() => (data?.links ?? []).filter((l) => ids.has(l.from) && ids.has(l.to)), [data, ids]);
  /* arranged in a worker; a small graph is quick enough to arrange right here */
  const [pos, setPos] = useState<Map<string, { x: number; y: number }>>(new Map());
  const [arranging, setArranging] = useState(false);
  const worker = useRef<Worker | null>(null);
  const seq = useRef(0);
  useEffect(() => () => worker.current?.terminate(), []);
  useEffect(() => {
    const ids = nodes.map((n) => n.id);
    const ask = ++seq.current;
    if (ids.length <= 120 || typeof Worker === 'undefined') {
      setPos(layoutGraph(ids, links));
      setArranging(false);
      return;
    }
    setArranging(true);
    if (!worker.current) worker.current = new Worker(new URL('../graph.worker.ts', import.meta.url), { type: 'module' });
    const w = worker.current;
    const onAnswer = (e: MessageEvent<{ seq: number; pos: [string, { x: number; y: number }][] }>): void => {
      if (e.data.seq !== seq.current) return;
      setPos(new Map(e.data.pos));
      setArranging(false);
    };
    const onFail = (): void => {
      /* no worker after all: arrange here rather than show nothing */
      if (ask === seq.current) setPos(layoutGraph(ids, links));
      setArranging(false);
    };
    w.addEventListener('message', onAnswer);
    w.addEventListener('error', onFail);
    w.postMessage({ seq: ask, ids, links });
    return () => {
      w.removeEventListener('message', onAnswer);
      w.removeEventListener('error', onFail);
    };
  }, [nodes, links]);
  const degree = useMemo(() => {
    const d = new Map<string, number>();
    for (const l of links) {
      d.set(l.from, (d.get(l.from) ?? 0) + 1);
      d.set(l.to, (d.get(l.to) ?? 0) + 1);
    }
    return d;
  }, [links]);

  /* the whole graph in view whenever what is drawn changes */
  const fit = useCallback(() => {
    const placed = nodes.map((n) => pos.get(n.id)).filter((p): p is { x: number; y: number } => !!p);
    if (!placed.length) return;
    const xs = placed.map((p) => p.x);
    const ys = placed.map((p) => p.y);
    const pad = 80;
    const x = Math.min(...xs) - pad;
    const y = Math.min(...ys) - pad;
    setBox({ x, y, w: Math.max(300, Math.max(...xs) + pad - x), h: Math.max(240, Math.max(...ys) + pad - y) });
  }, [nodes, pos]);
  useEffect(fit, [fit]);

  const focus = picked ?? hover;
  const near = useMemo(() => {
    if (!focus) return null;
    const s = new Set([focus]);
    for (const l of links) {
      if (l.from === focus) s.add(l.to);
      if (l.to === focus) s.add(l.from);
    }
    return s;
  }, [focus, links]);
  const q = filter.trim().toLowerCase();
  const matches = (title: string) => !!q && title.toLowerCase().includes(q);

  /* zoom about the pointer */
  const onWheel = (e: React.WheelEvent) => {
    const el = svg.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const fx = (e.clientX - r.left) / r.width;
    const fy = (e.clientY - r.top) / r.height;
    const k = Math.exp(e.deltaY * 0.0015);
    const w = Math.min(20000, Math.max(80, box.w * k));
    const h = (box.h * w) / box.w;
    setBox({ x: box.x + (box.w - w) * fx, y: box.y + (box.h - h) * fy, w, h });
  };
  const zoomedIn = box.w < 1400;

  const pickedNode = data?.nodes.find((n) => n.id === picked);
  const writable = !!vault && !!byVault[vault.id]?.writable;

  if (!vault)
    return (
      <div className={styles.none} data-testid="graph-none">
        No vault is open.
      </div>
    );

  return (
    <div className={styles.graphPage} data-testid="graph-view">
      <div className={styles.toolbar}>
        {shown.length > 1 && (
          <select value={vault.id} onChange={(e) => setVaultId(e.target.value)} data-testid="graph-vault">
            {shown.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
        )}
        <input type="text" className={styles.filter} placeholder="Find a page" value={filter} onChange={(e) => setFilter(e.target.value)} data-testid="graph-filter" />
        <label className={styles.check}>
          <input type="checkbox" checked={showMaps} onChange={(e) => setShowMaps(e.target.checked)} data-testid="graph-show-maps" /> Maps
        </label>
        <label className={styles.check}>
          <input type="checkbox" checked={showMissing} onChange={(e) => setShowMissing(e.target.checked)} data-testid="graph-show-missing" /> Pages not made yet
        </label>
        <span className={styles.grow} />
        <span className={styles.dim} data-testid="graph-counts">
          {nodes.filter((n) => n.kind === 'page').length} pages · {links.length} links{arranging ? ' · arranging…' : ''}
        </span>
        <button type="button" onClick={fit} data-testid="graph-fit">
          Fit
        </button>
        <button type="button" onClick={() => void useSystems.getState().refresh()} data-testid="graph-reload">
          Reload
        </button>
      </div>
      <div className={styles.body}>
        <div className={styles.canvas}>
          {nodes.length === 0 ? (
            <p className={styles.dim}>No pages yet. Pages and the links between them show here as they’re written.</p>
          ) : (
            <svg
              ref={svg}
              className={styles.svg}
              viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`}
              preserveAspectRatio="xMidYMid meet"
              onWheel={onWheel}
              onPointerDown={(e) => {
                if (e.target !== e.currentTarget) return;
                drag.current = { x: e.clientX, y: e.clientY, box };
                (e.currentTarget as Element).setPointerCapture(e.pointerId);
              }}
              onPointerMove={(e) => {
                const d = drag.current;
                const el = svg.current;
                if (!d || !el) return;
                const r = el.getBoundingClientRect();
                const scale = Math.max(d.box.w / r.width, d.box.h / r.height);
                setBox({ ...d.box, x: d.box.x - (e.clientX - d.x) * scale, y: d.box.y - (e.clientY - d.y) * scale });
              }}
              onPointerUp={(e) => {
                const d = drag.current;
                drag.current = null;
                /* a click on the background, not a drag, lets go of the picked page */
                if (d && Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) < 4) setPicked(null);
              }}
              data-testid="graph-svg"
            >
              {links.map((l) => {
                const a = pos.get(l.from);
                const b = pos.get(l.to);
                if (!a || !b) return null;
                const on = !near || (near.has(l.from) && near.has(l.to) && (l.from === focus || l.to === focus));
                return <line key={l.from + '>' + l.to} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className={on ? styles.link : styles.linkFaded} data-testid="graph-link" />;
              })}
              {nodes.map((n) => {
                const p = pos.get(n.id);
                if (!p) return null;
                const r = 5 + Math.sqrt(degree.get(n.id) ?? 0) * 2.6;
                const faded = (near && !near.has(n.id)) || (q && !matches(n.title));
                const cls = [styles.node, styles[n.kind], faded ? styles.faded : '', n.id === picked ? styles.picked : '', matches(n.title) ? styles.match : ''].join(' ');
                return (
                  <g
                    key={n.id}
                    className={cls}
                    transform={`translate(${p.x},${p.y})`}
                    onClick={() => setPicked(n.id)}
                    onPointerEnter={() => setHover(n.id)}
                    onPointerLeave={() => setHover((h) => (h === n.id ? null : h))}
                    data-testid="graph-node"
                    data-id={n.id}
                    data-kind={n.kind}
                  >
                    {n.kind === 'map' ? <rect x={-r} y={-r} width={r * 2} height={r * 2} rx={3} /> : <circle r={r} />}
                    {(zoomedIn || n.id === focus || matches(n.title) || (near?.has(n.id) ?? false)) && (
                      <text y={r + 13} textAnchor="middle">
                        {n.title}
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>
          )}
        </div>
        <aside className={styles.side} data-testid="graph-side">
          {!pickedNode && <p className={styles.dim}>Tap a dot to read its page. Scroll to zoom, drag to move around.</p>}
          {pickedNode?.kind === 'page' && <PageEditor key={pickedNode.id} vaultId={vault.id} path={pickedNode.id} readOnly onOpenPage={(p) => setPicked(p)} />}
          {pickedNode?.kind === 'map' && (
            <div className={styles.mapCard}>
              <h3>{pickedNode.title}</h3>
              <p className={styles.dim}>A map. The pages on it are joined to it here.</p>
              <div className={styles.row}>
                <button type="button" className="primary" onClick={() => useSystems.getState().openStudy(vault.id, pickedNode.id)} data-testid="graph-study">
                  Study
                </button>
                {writable && (
                  <button type="button" onClick={() => useSystems.getState().openMap(vault.id, pickedNode.id)}>
                    Edit map
                  </button>
                )}
              </div>
            </div>
          )}
          {pickedNode?.kind === 'missing' && (
            <div className={styles.mapCard}>
              <h3>{pickedNode.title}</h3>
              <p className={styles.dim}>Linked to, but there’s no page of this name yet.</p>
              {writable && (
                <button
                  type="button"
                  className="primary"
                  onClick={async () => {
                    const r = await window.matNotes.systems.ensurePage(vault.id, pickedNode.title);
                    if (!r.ok) return notify('That page can’t be made: ' + r.reason);
                    await useSystems.getState().refresh();
                    setPicked(r.path);
                  }}
                  data-testid="graph-make-page"
                >
                  Make this page
                </button>
              )}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
