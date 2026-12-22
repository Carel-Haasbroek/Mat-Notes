import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  ConnectionMode,
  Handle,
  MarkerType,
  MiniMap,
  NodeResizer,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
  type Edge,
  type Node,
  type NodeProps
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { colorValue, serializeCanvas, type Canvas, type CanvasNode, type Side } from '@shared/canvas';
import { resolvePage, titleOf } from '@shared/pages';
import { useApp } from '../state/app';
import { useSystems } from '../state/systems';
import {
  addPage,
  addText,
  connect,
  duplicate,
  facingSides,
  moveNodes,
  pushHistory,
  removeItems,
  resizeNode,
  updateEdge,
  updateNode,
  type History
} from '../recap/mapEdits';
import { AskText } from './Dialog';
import styles from './MapEditor.module.css';

/*
 * The map editor: a .canvas file drawn with React Flow. The canvas is the truth; every
 * change goes through a pure edit (recap/mapEdits.ts), is kept for undo, and is saved a
 * moment later over the version of the file that was opened. If the file changed in the
 * meantime (Obsidian, Drive, another coach), nothing is written and the editor says so.
 */

type Resized = (id: string, box: { x: number; y: number; width: number; height: number }) => void;
type NodeData = { node: CanvasNode; title: string; missing: boolean; editable: boolean; onResized: Resized };
type FlowNode = Node<NodeData>;

const SIDES: { side: Side; pos: Position }[] = [
  { side: 'top', pos: Position.Top },
  { side: 'right', pos: Position.Right },
  { side: 'bottom', pos: Position.Bottom },
  { side: 'left', pos: Position.Left }
];

function Handles() {
  return (
    <>
      {SIDES.map((s) => (
        <Handle key={s.side} id={s.side} type="source" position={s.pos} className={styles.handle} />
      ))}
    </>
  );
}

function Box(props: NodeProps<FlowNode> & { kind: string; children: React.ReactNode }) {
  const { node, editable } = props.data;
  const colour = colorValue(node.color);
  return (
    <div
      className={styles.box}
      data-kind={props.kind}
      style={colour ? ({ '--node-colour': colour } as React.CSSProperties) : undefined}
      data-testid="map-node"
      data-node-id={node.id}
    >
      {editable && (
        <NodeResizer
          isVisible={props.selected}
          minWidth={60}
          minHeight={30}
          lineClassName={styles.resizeLine}
          handleClassName={styles.resizeHandle}
          onResizeEnd={(_e, b) => props.data.onResized(node.id, b)}
        />
      )}
      <Handles />
      {props.children}
    </div>
  );
}

function PageNode(p: NodeProps<FlowNode>) {
  return (
    <Box {...p} kind={p.data.missing ? 'missing' : 'page'}>
      <span className={styles.title}>{p.data.title}</span>
      {p.data.missing && <span className={styles.sub}>page not found</span>}
    </Box>
  );
}

function TextNode(p: NodeProps<FlowNode>) {
  return (
    <Box {...p} kind="text">
      <span className={styles.text}>{p.data.node.text || ' '}</span>
    </Box>
  );
}

function LinkNode(p: NodeProps<FlowNode>) {
  return (
    <Box {...p} kind="link">
      <span className={styles.text}>{p.data.node.url}</span>
    </Box>
  );
}

function GroupNode(p: NodeProps<FlowNode>) {
  const { node, editable } = p.data;
  const colour = colorValue(node.color);
  return (
    <div className={styles.group} style={colour ? ({ '--node-colour': colour } as React.CSSProperties) : undefined} data-testid="map-group" data-node-id={node.id}>
      {editable && (
        <NodeResizer
          isVisible={p.selected}
          minWidth={80}
          minHeight={60}
          lineClassName={styles.resizeLine}
          handleClassName={styles.resizeHandle}
          onResizeEnd={(_e, b) => p.data.onResized(node.id, b)}
        />
      )}
      {node.label && <span className={styles.groupLabel}>{node.label}</span>}
    </div>
  );
}

const NODE_TYPES = { page: PageNode, text: TextNode, link: LinkNode, group: GroupNode };

function toFlowNodes(c: Canvas, pages: string[], editable: boolean, selected: Set<string>, onResized: Resized): FlowNode[] {
  return c.nodes.map((n, i) => {
    const kind = n.type === 'file' ? 'page' : n.type;
    const file = n.file ?? '';
    const missing = n.type === 'file' && /\.md$/i.test(file) && !resolvePage(file, pages);
    return {
      id: n.id,
      type: kind,
      position: { x: n.x, y: n.y },
      width: n.width,
      height: n.height,
      style: { width: n.width, height: n.height },
      zIndex: n.type === 'group' ? -1 : i,
      selected: selected.has(n.id),
      draggable: editable,
      connectable: editable && n.type !== 'group',
      data: { node: n, title: n.type === 'file' ? titleOf(file) : '', missing, editable, onResized }
    };
  });
}

function toFlowEdges(c: Canvas, selected: Set<string>): Edge[] {
  const byId = new Map(c.nodes.map((n) => [n.id, n]));
  return c.edges.map((e) => {
    const a = byId.get(e.fromNode)!;
    const b = byId.get(e.toNode)!;
    const sides = facingSides(a, b);
    const colour = colorValue(e.color) ?? 'var(--map-edge)';
    const marker = { type: MarkerType.ArrowClosed, color: colour, width: 18, height: 18 };
    return {
      id: e.id,
      source: e.fromNode,
      target: e.toNode,
      sourceHandle: e.fromSide ?? sides.from,
      targetHandle: e.toSide ?? sides.to,
      label: e.label,
      selected: selected.has(e.id),
      markerEnd: (e.toEnd ?? 'arrow') === 'arrow' ? marker : undefined,
      markerStart: e.fromEnd === 'arrow' ? marker : undefined,
      style: { stroke: colour, strokeWidth: 2 },
      labelBgStyle: { fill: 'var(--map-bg)' },
      labelStyle: { fill: 'var(--text)', fontSize: 13 },
      data: { testid: 'map-edge' }
    };
  });
}

type Ask =
  | { kind: 'page'; x: number; y: number }
  | { kind: 'text'; x: number; y: number }
  | { kind: 'editText'; id: string; value: string }
  | { kind: 'edgeLabel'; id: string; value: string };

function Editor(props: { vaultId: string; path: string }) {
  const notify = useApp((s) => s.notify);
  const listing = useSystems((s) => s.byVault[props.vaultId]);
  const refresh = useSystems((s) => s.refresh);
  const openPage = useSystems((s) => s.openPage);
  const flow = useReactFlow();

  const [canvas, setCanvas] = useState<Canvas | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [status, setStatus] = useState<'saved' | 'pending' | 'saving' | 'conflict' | 'gone' | 'failed'>('saved');
  const [ask, setAsk] = useState<Ask | null>(null);
  const [nodes, setNodes, onNodesChange] = useNodesState<FlowNode>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);

  const version = useRef('');
  const latest = useRef<Canvas | null>(null);
  const history = useRef<History>({ past: [], future: [] });
  const timer = useRef<number | undefined>(undefined);
  const editable = !!listing?.writable && status !== 'conflict' && status !== 'gone';
  const pages = useMemo(() => listing?.pages.map((p) => p.path) ?? [], [listing]);

  /* ---------- loading ---------- */
  const load = useCallback(async () => {
    const r = await window.matNotes.systems.readMap(props.vaultId, props.path);
    if ('error' in r) {
      setError(r.error);
      return;
    }
    version.current = r.version;
    latest.current = r.canvas;
    history.current = { past: [], future: [] };
    setCanvas(r.canvas);
    setProblems(r.problems);
    setStatus('saved');
    setError('');
    window.setTimeout(() => void flow.fitView({ padding: 0.2, maxZoom: 1.2 }), 30);
  }, [props.vaultId, props.path, flow]);

  useEffect(() => {
    void load();
  }, [load]);

  /* ---------- saving ---------- */
  const save = useCallback(async () => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    const c = latest.current;
    if (!c) return;
    setStatus('saving');
    const r = await window.matNotes.systems.writeMap(props.vaultId, props.path, serializeCanvas(c), version.current);
    if (r.ok) {
      version.current = r.version;
      /* a newer edit may have come in while this one was saving */
      setStatus(timer.current ? 'pending' : 'saved');
    } else if (r.reason === 'changed') setStatus('conflict');
    else if (r.reason === 'gone') setStatus('gone');
    else {
      setStatus('failed');
      notify('The map could not be saved: ' + r.reason);
    }
  }, [props.vaultId, props.path, notify]);

  /* anything not yet saved goes when the editor closes */
  useEffect(
    () => () => {
      if (timer.current) void save();
    },
    [save]
  );

  const commit = useCallback(
    (next: Canvas, keepHistory = true) => {
      const before = latest.current;
      if (!before || next === before) return;
      if (keepHistory) history.current = pushHistory(history.current, before);
      latest.current = next;
      setCanvas(next);
      setStatus('pending');
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void save(), 600);
    },
    [save]
  );

  /* ---------- the canvas as React Flow draws it ---------- */
  useEffect(() => {
    if (!canvas) return;
    const onResized: Resized = (id, box) => {
      if (latest.current) commit(resizeNode(latest.current, id, box));
    };
    setNodes((old) => toFlowNodes(canvas, pages, editable, new Set(old.filter((n) => n.selected).map((n) => n.id)), onResized));
    setEdges((old) => toFlowEdges(canvas, new Set(old.filter((e) => e.selected).map((e) => e.id))));
  }, [canvas, pages, editable, setNodes, setEdges, commit]);

  const undo = useCallback(() => {
    const h = history.current;
    const prev = h.past[h.past.length - 1];
    if (!prev || !latest.current) return;
    history.current = { past: h.past.slice(0, -1), future: [latest.current, ...h.future] };
    commit(prev, false);
  }, [commit]);
  const redo = useCallback(() => {
    const h = history.current;
    const next = h.future[0];
    if (!next || !latest.current) return;
    history.current = { past: [...h.past, latest.current], future: h.future.slice(1) };
    commit(next, false);
  }, [commit]);

  const selectedIds = () => ({
    nodes: nodes.filter((n) => n.selected).map((n) => n.id),
    edges: edges.filter((e) => e.selected).map((e) => e.id)
  });

  /* keyboard: undo, redo, duplicate; Delete is React Flow's own, handled in onDelete */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, textarea, [contenteditable="true"]') || ask) return;
      if (!(e.ctrlKey || e.metaKey) || !editable) return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) undo();
      else if (k === 'y' || (k === 'z' && e.shiftKey)) redo();
      else if (k === 'd') {
        const ids = selectedIds().nodes;
        if (ids.length && latest.current) commit(duplicate(latest.current, ids).canvas);
      } else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  /* ---------- editing ---------- */
  const centreOfView = () => {
    const el = document.querySelector('[data-testid="map-canvas"]')?.getBoundingClientRect();
    return el ? flow.screenToFlowPosition({ x: el.left + el.width / 2, y: el.top + el.height / 2 }) : { x: 0, y: 0 };
  };

  const placePage = async (title: string, x: number, y: number) => {
    const r = await window.matNotes.systems.ensurePage(props.vaultId, title);
    if (!r.ok) {
      notify(r.reason);
      return;
    }
    if (r.created) void refresh();
    if (latest.current) commit(addPage(latest.current, r.path, x, y).canvas);
  };

  const onConnect = (c: Connection) => {
    if (!latest.current || !c.source || !c.target) return;
    const r = connect(latest.current, c.source, c.target, (c.sourceHandle as Side) || undefined, (c.targetHandle as Side) || undefined);
    if (r.id) commit(r.canvas);
  };

  const status_ = {
    saved: 'Saved',
    pending: 'Unsaved changes…',
    saving: 'Saving…',
    conflict: 'Changed elsewhere',
    gone: 'File moved or deleted',
    failed: 'Not saved'
  }[status];

  if (error) return <p className={styles.problem}>This map can’t be opened: {error}</p>;

  return (
    <div className={styles.editor}>
      <div className={styles.bar}>
        <h3 className={styles.mapTitle} data-testid="map-title">
          {titleOf(props.path)}
        </h3>
        <span className={styles.status} data-status={status} data-testid="map-status">
          {listing && !listing.writable ? 'Read-only' : status_}
        </span>
        <span className={styles.grow} />
        <button type="button" onClick={() => void flow.fitView({ padding: 0.2, maxZoom: 1.2, duration: 200 })} title="Show the whole map" data-testid="map-fit">
          Fit
        </button>
        {editable && (
          <>
            <button type="button" onClick={() => setAsk({ kind: 'page', ...centreOfView() })} data-testid="map-add-page">
              Add technique
            </button>
            <button type="button" onClick={() => setAsk({ kind: 'text', ...centreOfView() })} data-testid="map-add-text">
              Add note
            </button>
            <button type="button" onClick={undo} title="Undo (Ctrl+Z)" data-testid="map-undo">
              Undo
            </button>
            <button type="button" onClick={redo} title="Redo (Ctrl+Y)" data-testid="map-redo">
              Redo
            </button>
          </>
        )}
      </div>

      {(status === 'conflict' || status === 'gone') && (
        <div className={styles.banner} data-testid="map-conflict">
          <span>
            {status === 'conflict'
              ? 'This map was changed somewhere else (Obsidian, Drive or another coach) since you opened it. Nothing of yours was saved over it.'
              : 'This map’s file was moved or deleted while it was open.'}
          </span>
          <button
            type="button"
            onClick={async () => {
              const name = titleOf(props.path) + ' (my copy ' + new Date().toISOString().slice(0, 10) + ')';
              const made = await window.matNotes.systems.createMap(props.vaultId, name);
              if (!made.ok) return notify(made.reason);
              const empty = await window.matNotes.systems.readMap(props.vaultId, made.path);
              if ('error' in empty || !latest.current) return;
              const w = await window.matNotes.systems.writeMap(props.vaultId, made.path, serializeCanvas(latest.current), empty.version);
              if (w.ok) {
                notify('Saved your version as “' + name + '”.');
                await refresh();
              }
            }}
            data-testid="map-keep-copy"
          >
            Save mine as a copy
          </button>
          {status === 'conflict' && (
            <button type="button" onClick={() => void load()} data-testid="map-reload">
              Open theirs
            </button>
          )}
        </div>
      )}
      {problems.length > 0 && (
        <p className={styles.problem} data-testid="map-problems">
          Some parts of this file couldn’t be drawn and are left out: {problems.join('; ')}.
        </p>
      )}

      <div className={styles.canvas} data-testid="map-canvas">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={NODE_TYPES}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          connectionMode={ConnectionMode.Loose}
          nodesDraggable={editable}
          nodesConnectable={editable}
          elementsSelectable
          deleteKeyCode={editable ? ['Delete', 'Backspace'] : null}
          zoomOnDoubleClick={false}
          minZoom={0.1}
          maxZoom={3}
          snapToGrid
          snapGrid={[10, 10]}
          proOptions={{ hideAttribution: true }}
          onConnect={onConnect}
          onNodeDragStop={(_e, _n, dragged) => {
            if (!latest.current) return;
            commit(moveNodes(latest.current, Object.fromEntries(dragged.map((d) => [d.id, d.position]))));
          }}
          onDelete={({ nodes: ns, edges: es }) => {
            if (latest.current && (ns.length || es.length))
              commit(
                removeItems(
                  latest.current,
                  ns.map((n) => n.id),
                  es.map((e) => e.id)
                )
              );
          }}
          onDoubleClick={(e) => {
            if (!editable || (e.target as HTMLElement).closest('.react-flow__node, .react-flow__edge')) return;
            setAsk({ kind: 'page', ...flow.screenToFlowPosition({ x: e.clientX, y: e.clientY }) });
          }}
          onNodeDoubleClick={(_e, n) => {
            const node = (n.data as NodeData).node;
            if (node.type === 'file' && node.file) openPage(props.vaultId, resolvePage(node.file, pages) ?? node.file);
            else if (node.type === 'text' && editable) setAsk({ kind: 'editText', id: node.id, value: node.text ?? '' });
            else if (node.type === 'link' && node.url) void window.matNotes.openExternal(node.url);
          }}
          onEdgeDoubleClick={(_e, edge) => {
            if (editable) setAsk({ kind: 'edgeLabel', id: edge.id, value: typeof edge.label === 'string' ? edge.label : '' });
          }}
        >
          <Background gap={20} size={1} color="var(--map-dot)" />
          <MiniMap pannable zoomable className={styles.minimap} maskColor="rgba(0,0,0,0.35)" />
        </ReactFlow>
        {canvas && canvas.nodes.length === 0 && (
          <div className={styles.emptyHint} data-testid="map-empty">
            {editable ? 'Double-click anywhere to add a technique.' : 'This map is empty.'}
          </div>
        )}
      </div>

      {ask?.kind === 'page' && (
        <AskText
          title="Add a technique"
          hint="Its page is made for you, or the existing page of that name is used, as in Obsidian."
          value=""
          maxLength={120}
          testId="map-ask"
          onCancel={() => setAsk(null)}
          onSave={(title) => {
            const { x, y } = ask;
            setAsk(null);
            void placePage(title, x, y);
          }}
        />
      )}
      {ask?.kind === 'text' && (
        <AskText
          title="Add a note"
          value=""
          maxLength={500}
          testId="map-ask"
          onCancel={() => setAsk(null)}
          onSave={(text) => {
            const { x, y } = ask;
            setAsk(null);
            if (latest.current) commit(addText(latest.current, text, x, y).canvas);
          }}
        />
      )}
      {ask?.kind === 'editText' && (
        <AskText
          title="Edit note"
          value={ask.value}
          maxLength={500}
          testId="map-ask"
          onCancel={() => setAsk(null)}
          onSave={(text) => {
            const id = ask.id;
            setAsk(null);
            if (latest.current) commit(updateNode(latest.current, id, { text }));
          }}
        />
      )}
      {ask?.kind === 'edgeLabel' && (
        <EdgeLabelAsk
          value={ask.value}
          onCancel={() => setAsk(null)}
          onSave={(label) => {
            const id = ask.id;
            setAsk(null);
            if (latest.current) commit(updateEdge(latest.current, id, { label: label || undefined }));
          }}
        />
      )}
    </div>
  );
}

/* a connector's label, with a way to take it off (AskText itself won't save an empty answer) */
function EdgeLabelAsk(props: { value: string; onSave: (v: string) => void; onCancel: () => void }) {
  return (
    <AskText
      title="Connector label"
      value={props.value}
      maxLength={80}
      testId="map-ask"
      onCancel={props.onCancel}
      onSave={(text) => props.onSave(text.trim())}
      extra={
        props.value ? (
          <button type="button" className={styles.linkBtn} onClick={() => props.onSave('')} data-testid="map-clear-label">
            Remove the label
          </button>
        ) : null
      }
    />
  );
}

/** The Map editor sub-tab: the map last opened from the Maps list. */
export function MapEditorPage() {
  const open = useSystems((s) => s.open);
  if (!open)
    return (
      <div className={styles.none} data-testid="map-none">
        <p>No map is open.</p>
        <p className={styles.dim}>Open one from Maps, or make a new one there.</p>
      </div>
    );
  return (
    <ReactFlowProvider key={open.vault + '|' + open.path}>
      <Editor vaultId={open.vault} path={open.path} />
    </ReactFlowProvider>
  );
}
