/*
 * The tools Mat Notes offers on its home screen, in the order they appear.
 *
 * Pure data, so the launcher, the tests and later the tab bar all read one list.
 * `ready` marks a tool that works in this build; the others show as "coming".
 */

export type ToolId = 'review' | 'recap' | 'editor';

export interface Tool {
  id: ToolId;
  name: string;
  blurb: string;
  ready: boolean;
}

export const TOOLS: readonly Tool[] = [
  {
    id: 'review',
    name: 'Match review',
    blurb: 'Watch footage, draw on the frame and keep comment threads on each moment.',
    ready: false
  },
  {
    id: 'recap',
    name: 'Recap tool',
    blurb: 'System maps whose nodes are technique pages, for study after class.',
    ready: false
  },
  {
    id: 'editor',
    name: 'Video editor',
    blurb: 'Download, cut and edit clips to share with students.',
    ready: false
  }
];
