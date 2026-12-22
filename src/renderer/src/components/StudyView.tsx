import { useCallback, useEffect, useMemo, useState } from 'react';
import { Background, ConnectionMode, MiniMap, ReactFlow, ReactFlowProvider, useNodesState, useReactFlow, type Edge } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import type { Canvas } from '@shared/canvas';
import { serializeCanvas } from '@shared/canvas';
import { titleOf } from '@shared/pages';
import { pathThrough, stepsOf } from '@shared/steps';
import { useApp } from '../state/app';
import { useSystems } from '../state/systems';
import { NODE_TYPES, toFlowEdges, toFlowNodes, type FlowNode } from './MapEditor';
import { MarkdownView } from './MarkdownView';
import { PageEditor } from './PageEditor';
import mapStyles from './MapEditor.module.css';
import styles from './Study.module.css';

interface CopyOf {
  vault: string;
  vaultName: string;
  path: string;
  version: string;
  copied: string;
}

const noResize = () => undefined;

/*
 * A map to study: tap a box to light up what leads to it and where it goes, and read its
 * page beside the map. The coach's steps play in order. Nothing here changes the map.
 */
function StudyCanvas(props: {
  canvas: Canvas;
  pages: string[];
  picked: string | null;
  onPick: (id: string | null) => void;
  testId: string;
}) {
  const flow = useReactFlow();
  const lit = useMemo(() => (props.picked ? pathThrough(props.canvas, props.picked) : null), [props.canvas, props.picked]);
  const wanted: FlowNode[] = useMemo(
    () =>
      toFlowNodes(props.canvas, props.pages, false, new Set(props.picked ? [props.picked] : []), noResize).map((n) => ({
        ...n,
        selectable: n.type !== 'group',
        className: !lit || n.type === 'group' ? undefined : lit.nodes.has(n.id) ? styles.lit : styles.faded
      })),
    [props.canvas, props.pages, props.picked, lit]
  );
  /* React Flow measures the boxes into this state; connectors are drawn from those sizes */
  const [nodes, setNodes, onNodesChange] = useNodesState<FlowNode>([]);
  useEffect(() => setNodes(wanted), [wanted, setNodes]);
  const edges: Edge[] = useMemo(
    () =>
      toFlowEdges(props.canvas, new Set()).map((e) => ({
        ...e,
        selectable: false,
        style: { ...e.style, opacity: !lit || lit.edges.has(e.id) ? 1 : 0.15 },
        animated: !!lit && lit.edges.has(e.id)
      })),
    [props.canvas, lit]
  );
  useEffect(() => {
    window.setTimeout(() => void flow.fitView({ padding: 0.15, maxZoom: 1.2 }), 30);
  }, [flow]);
  return (
    <div className={`${mapStyles.canvas} ${styles.canvas}`} data-testid={props.testId}>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={onNodesChange}
        nodeTypes={NODE_TYPES}
        connectionMode={ConnectionMode.Loose}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable
        onNodeClick={(_e, n) => props.onPick(n.type === 'group' ? null : n.id)}
        onPaneClick={() => props.onPick(null)}
        minZoom={0.1}
        maxZoom={2.5}
        proOptions={{ hideAttribution: true }}
        deleteKeyCode={null}
      >
        <Background gap={20} size={1} />
        <MiniMap pannable zoomable className={mapStyles.minimap} maskColor="rgba(0,0,0,0.35)" />
      </ReactFlow>
    </div>
  );
}

/* centres the map on a step's box */
function FollowStep(props: { id: string | null }) {
  const flow = useReactFlow();
  useEffect(() => {
    if (props.id) void flow.fitView({ nodes: [{ id: props.id }], padding: 1.4, maxZoom: 1.1, duration: 300 });
  }, [props.id, flow]);
  return null;
}

function Study(props: { vaultId: string; path: string }) {
  const notify = useApp((s) => s.notify);
  const vaults = useApp((s) => s.vaults);
  const listing = useSystems((s) => s.byVault[props.vaultId]);
  const byVault = useSystems((s) => s.byVault);
  const [canvas, setCanvas] = useState<Canvas | null>(null);
  const [version, setVersion] = useState('');
  const [error, setError] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const [step, setStep] = useState(-1);
  /* a page opened from a link in the side panel, rather than a box */
  const [sidePage, setSidePage] = useState<string | null>(null);
  const [original, setOriginal] = useState<{ state: 'same' | 'changed' | 'gone'; canvas?: Canvas; version?: string } | null>(null);
  const [sideBySide, setSideBySide] = useState(false);
  /* bumped on every read, so the original is looked at again too */
  const [reads, setReads] = useState(0);

  const load = useCallback(async () => {
    const r = await window.matNotes.systems.readMap(props.vaultId, props.path);
    if ('error' in r) return setError(r.error);
    setError('');
    setCanvas(r.canvas);
    setVersion(r.version);
    setReads((n) => n + 1);
  }, [props.vaultId, props.path]);
  useEffect(() => {
    void load();
  }, [load]);

  const copyOf = (canvas?.matnotes as { copyOf?: CopyOf } | undefined)?.copyOf;
  /* a student's copy: has the original changed since? */
  useEffect(() => {
    if (!copyOf) return setOriginal(null);
    void window.matNotes.systems.readMap(copyOf.vault, copyOf.path).then((r) => {
      if ('error' in r) setOriginal({ state: 'gone' });
      else setOriginal({ state: r.version === copyOf.version ? 'same' : 'changed', canvas: r.canvas, version: r.version });
    });
  }, [copyOf?.vault, copyOf?.path, copyOf?.version, reads]); // eslint-disable-line react-hooks/exhaustive-deps

  const pages = useMemo(() => listing?.pages.map((p) => p.path) ?? [], [listing]);
  const steps = useMemo(() => (canvas ? stepsOf(canvas) : []), [canvas]);
  const node = canvas?.nodes.find((n) => n.id === picked);

  const go = (i: number) => {
    setStep(i);
    setPicked(steps[i] ?? null);
    setSidePage(null);
  };
  const pick = (id: string | null) => {
    setPicked(id);
    setSidePage(null);
    setStep(id ? steps.indexOf(id) : -1);
  };

  const otherWritable = vaults.filter((v) => v.available && v.writable && v.id !== props.vaultId);
  const makeCopy = async () => {
    const to = otherWritable.find((v) => v.isDefault) ?? otherWritable[0];
    if (!to) return;
    const r = await window.matNotes.systems.copyMap(props.vaultId, props.path, to.id);
    if ('error' in r) return notify('The copy could not be made: ' + r.error);
    await useSystems.getState().refresh();
    notify('Your copy is in “' + to.name + '”: ' + titleOf(r.path) + '. It tells you when the original changes.');
    useSystems.getState().openStudy(to.id, r.path);
  };
  const exportPhone = async () => {
    const r = await window.matNotes.systems.exportPhone(props.vaultId, props.path);
    if (!r) return;
    if ('error' in r) return notify('The phone file could not be made: ' + r.error);
    notify(
      'Saved ' +
        r.file +
        ': the map and ' +
        r.pages +
        ' page' +
        (r.pages === 1 ? '' : 's') +
        (r.leftOut.length ? '. Left out (clips, or too big): ' + r.leftOut.join(', ') : '') +
        '. It opens in any phone browser.'
    );
  };
  const markSeen = async () => {
    if (!canvas || !copyOf || !original?.version) return;
    const next: Canvas = { ...canvas, matnotes: { ...(canvas.matnotes as object), copyOf: { ...copyOf, version: original.version } } };
    const r = await window.matNotes.systems.writeMap(props.vaultId, props.path, serializeCanvas(next), version);
    if (!r.ok) return notify('That could not be saved: ' + (r.reason === 'changed' ? 'your copy changed elsewhere; try again.' : r.reason));
    setSideBySide(false);
    await load();
  };

  if (error) return <p className={styles.problem}>This map can’t be read: {error}</p>;
  if (!canvas) return null;

  return (
    <div className={`${mapStyles.editor} ${styles.study}`} data-testid="study">
      <div className={styles.toolbar}>
        <h3 className={styles.title} data-testid="study-title">
          {titleOf(props.path)}
        </h3>
        {steps.length > 0 && (
          <span className={styles.steps} data-testid="study-steps">
            <button type="button" disabled={step <= 0} onClick={() => go(step - 1)} data-testid="study-prev">
              ◀
            </button>
            <span data-testid="study-step-label">{step < 0 ? steps.length + ' steps' : 'Step ' + (step + 1) + ' of ' + steps.length}</span>
            <button type="button" disabled={step >= steps.length - 1} onClick={() => go(step + 1)} data-testid="study-next">
              {step < 0 ? 'Start ▶' : '▶'}
            </button>
          </span>
        )}
        <span className={styles.grow} />
        {byVault[props.vaultId]?.writable && (
          <button type="button" onClick={() => useSystems.getState().openMap(props.vaultId, props.path)} data-testid="study-edit">
            Edit map
          </button>
        )}
        {otherWritable.length > 0 && !copyOf && (
          <button type="button" onClick={() => void makeCopy()} title="A copy of your own to change; it tells you when the original changes" data-testid="study-copy">
            Make my copy
          </button>
        )}
        <button type="button" onClick={() => void exportPhone()} title="The map and its pages as one file that opens on a phone" data-testid="study-phone">
          For phone…
        </button>
        <button type="button" onClick={() => void load()} title="Read the map again" data-testid="study-reload">
          Reload
        </button>
      </div>

      {copyOf && original?.state === 'changed' && (
        <div className={styles.banner} data-testid="study-original-changed">
          <span>
            The original, “{titleOf(copyOf.path)}” in {copyOf.vaultName}, has changed since you copied it. Your copy stays as it is.
          </span>
          <button type="button" onClick={() => setSideBySide((v) => !v)} data-testid="study-side-by-side">
            {sideBySide ? 'Hide the original' : 'Side by side'}
          </button>
          <button type="button" onClick={() => void markSeen()} data-testid="study-seen">
            Mark as seen
          </button>
        </div>
      )}
      {copyOf && original?.state === 'gone' && (
        <div className={styles.note} data-testid="study-original-gone">
          Copied from “{titleOf(copyOf.path)}” in {copyOf.vaultName}, which isn’t there now (moved, deleted, or that vault isn’t open).
        </div>
      )}

      <div className={styles.body}>
        <div className={styles.maps}>
          <ReactFlowProvider>
            <StudyCanvas canvas={canvas} pages={pages} picked={picked} onPick={pick} testId="study-canvas" />
            <FollowStep id={step >= 0 ? (steps[step] ?? null) : null} />
          </ReactFlowProvider>
          {sideBySide && original?.canvas && (
            <div className={styles.originalBox}>
              <div className={styles.originalLabel}>The original now</div>
              <ReactFlowProvider>
                <StudyCanvas canvas={original.canvas} pages={byVault[copyOf!.vault]?.pages.map((p) => p.path) ?? []} picked={null} onPick={() => undefined} testId="study-original" />
              </ReactFlowProvider>
            </div>
          )}
        </div>
        <aside className={styles.side} data-testid="study-side">
          {sidePage ? (
            <PageEditor key={sidePage} vaultId={props.vaultId} path={sidePage} readOnly onOpenPage={setSidePage} />
          ) : node?.type === 'file' && node.file && /\.md$/i.test(node.file) ? (
            <PageEditor key={node.file} vaultId={props.vaultId} path={node.file} readOnly onOpenPage={setSidePage} />
          ) : node?.type === 'text' ? (
            <div className={styles.textNote} data-testid="study-text">
              <MarkdownView text={node.text ?? ''} embeds={{}} exists={() => false} onLink={() => undefined} />
            </div>
          ) : (
            <p className={styles.dim} data-testid="study-hint">
              Tap a box to read its page. What leads to it and where it goes light up.
              {steps.length > 0 ? ' Or press Start to go through the steps your coach set.' : ''}
            </p>
          )}
        </aside>
      </div>
    </div>
  );
}

/** The Study sub-tab: the map last opened for study. */
export function StudyPage() {
  const study = useSystems((s) => s.study);
  if (!study)
    return (
      <div className={styles.none} data-testid="study-none">
        <p>No map open for study.</p>
        <p className={styles.dim}>Pick one in Maps and press Study.</p>
      </div>
    );
  return <Study key={study.vault + '|' + study.path} vaultId={study.vault} path={study.path} />;
}
