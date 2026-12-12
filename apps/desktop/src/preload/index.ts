import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { API_GLOBAL_NAME } from '../shared/ipc'
import { createMathBankApi } from './api'

contextBridge.exposeInMainWorld(
  API_GLOBAL_NAME,
  createMathBankApi((channel, ...args) => ipcRenderer.invoke(channel, ...args), file => webUtils.getPathForFile(file))
)
