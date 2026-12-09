// 自定义工作区插件：在保存前把标记为签名图案的图章批注（subject = 'kaijuan:signature'）
// 通过 EmbedPDF 引擎的 annotations.flatten 永久写入页面内容流（设计 §7.3）。
import { createCapabilityToken, definePlugin } from '@embedpdf/core';

export const SIGNATURE_SUBJECT = 'kaijuan:signature';

export interface SignatureFlattenCapability {
  /** 检查指定文档是否有尚未压平的签名图案。 */
  hasPendingSignatures(documentId?: string): Promise<boolean>;
  /** 把指定文档中全部签名图案压平进页面内容流，返回压平的数量。 */
  flattenSignatures(documentId?: string): Promise<number>;
}

export const SignatureFlattenToken = createCapabilityToken<SignatureFlattenCapability>(
  'kaijuan.signatureFlatten',
);

export function signatureFlattenPlugin() {
  return definePlugin({
    id: 'kaijuan.signatureFlatten',
    scope: 'workspace',
    token: SignatureFlattenToken,
    create: (ctx) => ({
      api: {
        async hasPendingSignatures(documentId?: string): Promise<boolean> {
          const doc = ctx.documentHandle(documentId);
          if (doc === null) return false;
          const { pages } = await doc.pages.list();
          for (const page of pages) {
            const { annotations } = await doc.page(page.ref).annotations.list();
            if (annotations.some((a) => a.subtype === 'stamp' && a.subject === SIGNATURE_SUBJECT)) {
              return true;
            }
          }
          return false;
        },

        async flattenSignatures(documentId?: string): Promise<number> {
          const doc = ctx.documentHandle(documentId);
          if (doc === null) return 0;
          const { pages } = await doc.pages.list();
          let flattened = 0;
          for (const page of pages) {
            const { annotations } = await doc.page(page.ref).annotations.list();
            const sigRefs = annotations
              .filter((a) => a.subtype === 'stamp' && a.subject === SIGNATURE_SUBJECT)
              .map((a) => a.ref);
            if (sigRefs.length > 0) {
              await doc.page(page.ref).annotations.flatten(sigRefs);
              flattened += sigRefs.length;
            }
          }
          return flattened;
        },
      },
    }),
  });
}
