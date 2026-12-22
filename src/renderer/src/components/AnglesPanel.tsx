import { useState } from 'react';
import { FRAME, MAIN, fmtOffset, type Angle } from '@shared/angles';
import { fmt } from '@shared/sessions';
import styles from './Review.module.css';

export interface TileInfo {
  id: string;
  label: string;
  kind: 'file' | 'youtube';
  /** what to say over it, if anything: not started, ended, loading, file not found */
  state: string;
}

/*
 * The strip of small angles under the large one. Each tile is an empty box the video
 * layer lines its picture up with; the label and state sit beneath it.
 */
export function AngleTiles(props: {
  tiles: TileInfo[];
  disabled: boolean;
  side: boolean;
  setBox: (id: string, el: HTMLDivElement | null) => void;
  onPick: (id: string) => void;
}) {
  if (!props.tiles.length) return null;
  return (
    <div className={styles.tiles} data-testid="angle-tiles">
      {props.tiles.map((t) => (
        <button
          key={t.id}
          type="button"
          className={styles.tile}
          disabled={props.disabled}
          onClick={() => props.onPick(t.id)}
          title={props.side ? 'Show beside the large angle' : 'Make this the large angle'}
          data-testid="angle-tile"
          data-angle-id={t.id}
        >
          <div className={styles.tileBox} ref={(el) => props.setBox(t.id, el)} />
          <span className={styles.tileLabel}>{t.label}</span>
          <span className={styles.tileNote} data-testid="angle-tile-state">
            {t.state || (t.kind === 'youtube' ? 'YouTube · syncs to about ¼ s' : '')}
          </span>
        </button>
      ))}
    </div>
  );
}

export interface AnglesPanelProps {
  mainLabel: string;
  angles: Angle[];
  writable: boolean;
  lining: boolean;
  layout: 'lead' | 'side';
  missing: Record<string, boolean>;
  /** session time, and an angle's own time, for lining up */
  sessionTime: number;
  angleTime: (id: string) => number;
  onAddFile: () => void;
  onAddYouTube: (text: string) => boolean;
  onLabel: (id: string, label: string) => void;
  onNudge: (id: string, by: number) => void;
  onStep: (id: string, by: number) => void;
  onMatch: (id: string) => void;
  onRemove: (id: string) => void;
  onLocate: (id: string) => void;
  onLayout: (layout: 'lead' | 'side') => void;
  onLining: (on: boolean) => void;
  onClose: () => void;
}

const NUDGES: [number, string][] = [
  [-0.1, '−0.1 s'],
  [-FRAME, '−1 frame'],
  [FRAME, '+1 frame'],
  [0.1, '+0.1 s']
];
const STEPS: [number, string][] = [
  [-1, '−1 s'],
  [-0.1, '−0.1'],
  [-FRAME, '−1 f'],
  [FRAME, '+1 f'],
  [0.1, '+0.1'],
  [1, '+1 s']
];

/*
 * Adding, naming and lining up a session's camera angles. It sits under the video
 * rather than over it, so the angles can be watched while they are lined up.
 */
export function AnglesPanel(p: AnglesPanelProps) {
  const [yt, setYt] = useState('');
  return (
    <section className={styles.anglesPanel} data-testid="angles-panel">
      <header className={styles.anglesHead}>
        <h3>Camera angles</h3>
        <span className={styles.grow} />
        {p.angles.length > 0 && (
          <span className={styles.segmented} role="radiogroup" aria-label="Layout">
            <button type="button" role="radio" aria-checked={p.layout === 'lead'} className={p.layout === 'lead' ? styles.selected : ''} onClick={() => p.onLayout('lead')} data-testid="angle-layout-lead">
              Large + tiles
            </button>
            <button type="button" role="radio" aria-checked={p.layout === 'side'} className={p.layout === 'side' ? styles.selected : ''} onClick={() => p.onLayout('side')} data-testid="angle-layout-side">
              Side by side
            </button>
          </span>
        )}
        <button type="button" className={styles.small} onClick={p.onClose} data-testid="angles-close">
          Close
        </button>
      </header>

      {p.writable && (
        <div className={styles.angleAdd}>
          <button type="button" onClick={p.onAddFile} data-testid="angle-add-file">
            Add a video file…
          </button>
          <form
            className={styles.angleYt}
            onSubmit={(e) => {
              e.preventDefault();
              if (p.onAddYouTube(yt)) setYt('');
            }}
          >
            <input type="text" value={yt} onChange={(e) => setYt(e.target.value)} placeholder="or paste a YouTube link" aria-label="YouTube link for a new angle" data-testid="angle-yt-input" />
            <button type="submit" disabled={!yt.trim()} data-testid="angle-add-yt">
              Add
            </button>
          </form>
        </div>
      )}

      {p.angles.length > 0 && (
        <div className={styles.lineUp}>
          <button type="button" className={p.lining ? 'primary' : ''} disabled={!p.writable} onClick={() => p.onLining(!p.lining)} data-testid="angle-lineup">
            {p.lining ? 'Done lining up' : 'Line up angles…'}
          </button>
          <span className={styles.hintText}>
            {p.lining
              ? 'Pause the main video on a moment that is easy to spot in every angle, like the hand slap. Step each angle to the same moment, then press “Matches”.'
              : 'Each angle plays in step with the main video. Nudge one while it plays if it is a little off.'}
          </span>
        </div>
      )}

      <div className={styles.angleRows}>
        <div className={styles.angleRow} data-angle-id={MAIN}>
          <span className={styles.angleName}>{p.mainLabel}</span>
          <span className={styles.angleSrc}>Main video · sets the timeline</span>
          {p.lining && <span className={`${styles.angleClock} mono`}>{fmt(p.sessionTime)}</span>}
        </div>
        {p.angles.map((a) => (
          <div key={a.id} className={styles.angleRow} data-testid="angle-row" data-angle-id={a.id}>
            <input
              className={styles.angleName}
              defaultValue={a.label}
              disabled={!p.writable}
              aria-label="Angle name"
              maxLength={40}
              onBlur={(e) => {
                const v = e.target.value.trim();
                if (v && v !== a.label) p.onLabel(a.id, v);
              }}
              data-testid="angle-label"
            />
            <span className={styles.angleSrc} title={a.kind === 'file' ? a.filePath : a.url}>
              {a.kind === 'file' ? a.fileName : 'YouTube ' + a.videoId}
              {p.missing[a.id] && (
                <>
                  {' · '}
                  <strong>file not found</strong>{' '}
                  <button type="button" className={styles.linkBtn} onClick={() => p.onLocate(a.id)} data-testid="angle-locate">
                    Locate…
                  </button>
                </>
              )}
            </span>
            <span className={`${styles.angleOffset} mono`} title="How far this angle is shifted from the main video" data-testid="angle-offset">
              {fmtOffset(a.offset)}
            </span>
            {p.lining ? (
              <span className={styles.angleTools}>
                <span className={`${styles.angleClock} mono`} data-testid="angle-clock">
                  {fmt(p.angleTime(a.id))}
                </span>
                {STEPS.map(([by, label]) => (
                  <button key={label} type="button" className={styles.small} onClick={() => p.onStep(a.id, by)} data-testid="angle-step" data-by={by}>
                    {label}
                  </button>
                ))}
                <button type="button" className={`${styles.small} primary`} onClick={() => p.onMatch(a.id)} data-testid="angle-match">
                  Matches
                </button>
              </span>
            ) : (
              <span className={styles.angleTools}>
                {NUDGES.map(([by, label]) => (
                  <button key={label} type="button" className={styles.small} disabled={!p.writable} onClick={() => p.onNudge(a.id, by)} title={'Shift this angle ' + label} data-testid="angle-nudge" data-by={by}>
                    {label}
                  </button>
                ))}
              </span>
            )}
            {p.writable && (
              <button type="button" className={styles.small} onClick={() => p.onRemove(a.id)} title="Remove this angle" data-testid="angle-remove">
                Remove
              </button>
            )}
          </div>
        ))}
      </div>
      {!p.angles.length && <p className={styles.hintText}>Add another camera’s video of the same session, and it plays in step with this one.</p>}
    </section>
  );
}
