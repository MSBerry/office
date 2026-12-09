// 外壳与文档模块之间唯一的契约（spec §4.3）：外壳按扩展名派发，对 PDF 细节一无所知。
import type { ComponentType } from 'react';

export interface RibbonTabSpec {
  id: string;
  label: string;
}

export interface RibbonContentProps {
  tabId: string;
  onOpenFile(): void;
  onSave(): void;
  onSaveAs(): void;
}

export interface DocumentViewProps {
  docId: string;
  path: string;
  onOpenPath(path: string): void;
  onReplaceDocumentBytes(bytes: Uint8Array, options?: { structural?: boolean }): Promise<void>;
}

export interface DocumentModule {
  id: string;
  extensions: readonly string[];
  ribbonTabs: readonly RibbonTabSpec[];
  DocumentView: ComponentType<DocumentViewProps>;
  RibbonContent: ComponentType<RibbonContentProps>;
  StatusBarContent: ComponentType;
}
