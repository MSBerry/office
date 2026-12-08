import type { KaijuanApi } from '../shared/ipc.ts';

declare global {
  interface Window {
    kaijuan: KaijuanApi;
  }
}
