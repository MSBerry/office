import { StrictMode, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { createUniver, LocaleType, mergeLocales } from '@univerjs/presets';
import { UniverSheetsCorePreset } from '@univerjs/preset-sheets-core';
import UniverPresetSheetsCoreZhCN from '@univerjs/preset-sheets-core/locales/zh-CN';
import { UniverSheetsFilterPreset } from '@univerjs/preset-sheets-filter';
import UniverPresetSheetsFilterZhCN from '@univerjs/preset-sheets-filter/locales/zh-CN';
import { UniverSheetsSortPreset } from '@univerjs/preset-sheets-sort';
import UniverPresetSheetsSortZhCN from '@univerjs/preset-sheets-sort/locales/zh-CN';
import { UniverSheetsFindReplacePreset } from '@univerjs/preset-sheets-find-replace';
import UniverPresetSheetsFindReplaceZhCN from '@univerjs/preset-sheets-find-replace/locales/zh-CN';
import { UniverSheetsConditionalFormattingPreset } from '@univerjs/preset-sheets-conditional-formatting';
import UniverPresetSheetsConditionalFormattingZhCN from '@univerjs/preset-sheets-conditional-formatting/locales/zh-CN';
import { UniverSheetsDataValidationPreset } from '@univerjs/preset-sheets-data-validation';
import UniverPresetSheetsDataValidationZhCN from '@univerjs/preset-sheets-data-validation/locales/zh-CN';
import { UniverSheetsHyperLinkPreset } from '@univerjs/preset-sheets-hyper-link';
import UniverPresetSheetsHyperLinkZhCN from '@univerjs/preset-sheets-hyper-link/locales/zh-CN';
import { UniverSheetsNotePreset } from '@univerjs/preset-sheets-note';
import UniverPresetSheetsNoteZhCN from '@univerjs/preset-sheets-note/locales/zh-CN';
import { UniverSheetsDrawingPreset } from '@univerjs/preset-sheets-drawing';
import UniverPresetSheetsDrawingZhCN from '@univerjs/preset-sheets-drawing/locales/zh-CN';
import './styles.css';

declare global {
  interface Window {
    s0Host: {
      loadSampleData: (name: string) => Promise<{ parseMs: number; data: Record<string, unknown> }>;
      saveFormulaResult: (workbookData: unknown) => Promise<{ outPath: string }>;
      getMemoryMB: () => Promise<{ totalWorkingSetMB: number; rendererWorkingSetMB: number }>;
      reportDone: (report: unknown) => Promise<void>;
    };
  }
}

function createFullUniver(container: HTMLElement) {
  return createUniver({
    locale: LocaleType.ZH_CN,
    locales: {
      [LocaleType.ZH_CN]: mergeLocales(
        UniverPresetSheetsCoreZhCN,
        UniverPresetSheetsFilterZhCN,
        UniverPresetSheetsSortZhCN,
        UniverPresetSheetsFindReplaceZhCN,
        UniverPresetSheetsConditionalFormattingZhCN,
        UniverPresetSheetsDataValidationZhCN,
        UniverPresetSheetsHyperLinkZhCN,
        UniverPresetSheetsNoteZhCN,
        UniverPresetSheetsDrawingZhCN,
      ),
    },
    presets: [
      UniverSheetsCorePreset({
        container,
        header: true,
        toolbar: true,
        footer: true,
      }),
      UniverSheetsFilterPreset(),
      UniverSheetsSortPreset(),
      UniverSheetsFindReplacePreset(),
      UniverSheetsConditionalFormattingPreset(),
      UniverSheetsDataValidationPreset(),
      UniverSheetsHyperLinkPreset(),
      UniverSheetsNotePreset(),
      UniverSheetsDrawingPreset(),
    ],
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForFormulaValue(
  wb: { save: () => { sheets: Record<string, { name: string; cellData?: Record<number, Record<number, { v?: unknown }>> }> } },
  sheetName: string,
  row: number,
  col: number,
  timeoutMs = 15000,
): Promise<unknown> {
  const start = performance.now();
  while (performance.now() - start < timeoutMs) {
    const snap = wb.save();
    const sheet = Object.values(snap.sheets).find((s) => s.name === sheetName);
    const val = sheet?.cellData?.[row]?.[col]?.v;
    if (val !== undefined && val !== null && val !== '') return val;
    await sleep(60);
  }
  return undefined;
}

function App() {
  const hostRef = useRef<HTMLDivElement>(null);
  const ranRef = useRef(false);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const container = document.createElement('div');
    container.style.height = '100%';
    container.style.width = '100%';
    host.append(container);

    const { univer, univerAPI } = createFullUniver(container);
    univerAPI.createWorkbook({ id: 'boot-blank', name: '空白表' });

    // StrictMode 下只跑一次完整基准，但保留上面真实 mount/unmount 周期来验证 React 19 StrictMode 无报错
    const timer = setTimeout(async () => {
      if (ranRef.current) return;
      ranRef.current = true;
      const errors: string[] = [];
      const onErr = (ev: ErrorEvent) => errors.push(ev.message);
      const onRej = (ev: PromiseRejectionEvent) => errors.push(String(ev.reason));
      window.addEventListener('error', onErr);
      window.addEventListener('unhandledrejection', onRej);

      try {
        await sleep(300);
        const canvases = Array.from(container.querySelectorAll('canvas')).map((c) => c.getBoundingClientRect());
        const mainCanvas = canvases.sort((a, b) => b.width * b.height - a.width * a.height)[0];
        const canvasRect = mainCanvas;
        const memBaseline = await window.s0Host.getMemoryMB();

        // ─── S0 #5: formulas-suite.xlsx 公式计算 + 保存回写 ───
        const fSample = await window.s0Host.loadSampleData('formulas-suite');
        const fWb = univerAPI.createWorkbook(fSample.data);
        const fLastVal = await waitForFormulaValue(fWb as never, '汇总', 9, 1, 10000);
        await sleep(300);
        const fSnap = fWb.save();
        const fSaved = await window.s0Host.saveFormulaResult(fSnap);

        // ─── S0 #3A: 10 万单元格（含 2 万公式）性能 ───
        const bigSample = await window.s0Host.loadSampleData('big-100k');
        const tCreate0 = performance.now();
        const bigWb1 = univerAPI.createWorkbook(bigSample.data);
        const createBigMs = Math.round(performance.now() - tCreate0);
        const sumVal1 = await waitForFormulaValue(bigWb1 as never, '大表汇总', 0, 1, 15000);
        const calcBigMs = Math.round(performance.now() - tCreate0);

        // 修改 B2 触发增量重算计时
        const tEdit0 = performance.now();
        const dataSheet = bigWb1.getSheetByName('十万数据');
        if (dataSheet) {
          dataSheet.getRange('B2').setValue(999);
        }
        let sumValAfterEdit = sumVal1;
        while (performance.now() - tEdit0 < 10000) {
          const snap = bigWb1.save() as {
            sheets: Record<string, { name: string; cellData?: Record<number, Record<number, { v?: unknown }>> }>;
          };
          const s = Object.values(snap.sheets).find((x) => x.name === '大表汇总');
          const cur = s?.cellData?.[0]?.[1]?.v;
          if (cur !== undefined && cur !== sumVal1) {
            sumValAfterEdit = cur;
            break;
          }
          await sleep(40);
        }
        const recalcEditMs = Math.round(performance.now() - tEdit0);
        const memAfter1Big = await window.s0Host.getMemoryMB();

        // ─── S0 #3B: 对比策略 A（单 Univer 多 Unit：3 个大表）───
        const bigData2 = structuredClone(bigSample.data);
        bigData2.id = 'big-100k-2';
        const bigData3 = structuredClone(bigSample.data);
        bigData3.id = 'big-100k-3';
        univerAPI.createWorkbook(bigData2);
        univerAPI.createWorkbook(bigData3);
        await sleep(800);
        const memSingleUniver3Big = await window.s0Host.getMemoryMB();

        // 释放后测策略 B（3 个独立 Univer 实例，各持 1 个大表）
        univerAPI.disposeUnit('big-100k-2');
        univerAPI.disposeUnit('big-100k-3');
        univerAPI.disposeUnit(bigWb1.getId());
        await sleep(500);

        const extraInstances: Array<{ dispose: () => void; el: HTMLDivElement }> = [];
        for (let i = 0; i < 3; i++) {
          const box = document.createElement('div');
          box.style.width = '1200px';
          box.style.height = '700px';
          box.style.display = i === 0 ? 'block' : 'none';
          host.append(box);
          const inst = createFullUniver(box);
          const d = structuredClone(bigSample.data);
          d.id = `multi-inst-${i}`;
          inst.univerAPI.createWorkbook(d);
          extraInstances.push({ dispose: () => inst.univer.dispose(), el: box });
        }
        await sleep(1000);
        const memMultiUniver3Big = await window.s0Host.getMemoryMB();

        for (const inst of extraInstances) {
          inst.dispose();
          inst.el.remove();
        }

        await window.s0Host.reportDone({
          ok: errors.length === 0 && (canvasRect?.width ?? 0) > 200 && (canvasRect?.height ?? 0) > 200,
          errors,
          canvasWidth: Math.round(canvasRect?.width ?? 0),
          canvasHeight: Math.round(canvasRect?.height ?? 0),
          s05_formulas: {
            parseMs: fSample.parseMs,
            lastFormulaVal: fLastVal,
            outPath: fSaved.outPath,
          },
          s03_big100k: {
            parseMs: bigSample.parseMs,
            createBigMs,
            calcBigMs,
            recalcEditMs,
            sumVal1,
            sumValAfterEdit,
          },
          memory: {
            baseline: memBaseline,
            after1Big: memAfter1Big,
            singleUniver3Big: memSingleUniver3Big,
            multiUniver3Big: memMultiUniver3Big,
          },
        });
      } catch (err) {
        await window.s0Host.reportDone({
          ok: false,
          errors: [...errors, err instanceof Error ? err.stack ?? err.message : String(err)],
        });
      } finally {
        window.removeEventListener('error', onErr);
        window.removeEventListener('unhandledrejection', onRej);
      }
    }, 300);

    return () => {
      clearTimeout(timer);
      queueMicrotask(() => {
        univer.dispose();
        container.remove();
      });
    };
  }, []);

  return <div ref={hostRef} className="h-full w-full" />;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
