// 任务进程入口。跑在 Electron 的 utilityProcess 里，不是渲染进程，也不是普通 Node 进程。
// 真正的任务在 Task 12 接进来。
process.parentPort.on('message', () => {
  process.parentPort.postMessage({ ok: false, error: '还没有实现任何任务' });
});
