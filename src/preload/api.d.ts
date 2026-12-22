import type { MatNotesApi } from '../shared/api';

declare global {
  interface Window {
    matNotes: MatNotesApi;
  }
}

export {};
