/*
 * The tools Mat Notes offers on its home screen, in the order they appear.
 *
 * Pure data, so the launcher, the tab bar and the tests all read one list. A tool
 * that is `ready` opens as a tab along the top, with its sub-tabs beneath; the others
 * show on the home screen as "coming".
 */

export type ToolId = 'review' | 'recap' | 'editor';

export interface SubTab {
  id: string;
  name: string;
}

export interface Tool {
  id: ToolId;
  name: string;
  blurb: string;
  ready: boolean;
  /** the pages inside the tool, the first one shown when it opens */
  tabs: readonly SubTab[];
}

export const TOOLS: readonly Tool[] = [
  {
    id: 'review',
    name: 'Match review',
    blurb: 'Watch footage, draw on the frame and keep comment threads on each moment.',
    ready: true,
    tabs: [
      { id: 'sessions', name: 'Sessions' },
      { id: 'review', name: 'Review' },
      { id: 'summary', name: 'Summary' }
    ]
  },
  {
    id: 'recap',
    name: 'Recap tool',
    blurb: 'System maps whose nodes are technique pages, for study after class.',
    ready: true,
    tabs: [
      { id: 'maps', name: 'Maps' },
      { id: 'editor', name: 'Map editor' },
      { id: 'study', name: 'Study' },
      { id: 'pages', name: 'Pages' },
      { id: 'graph', name: 'Graph' }
    ]
  },
  {
    id: 'editor',
    name: 'Video editor',
    blurb: 'Download, cut and edit clips to share with students.',
    ready: true,
    tabs: [
      { id: 'clips', name: 'Clips' },
      { id: 'clipper', name: 'Clipper' },
      { id: 'download', name: 'Downloader' }
    ]
  }
];

export function toolById(id: string): Tool | undefined {
  return TOOLS.find((t) => t.id === id);
}
