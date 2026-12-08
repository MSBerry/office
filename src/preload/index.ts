// 渲染进程唯一能看到的桥。白名单在 Task 9 填满。
import { contextBridge } from 'electron';

contextBridge.exposeInMainWorld('kaijuan', {});
