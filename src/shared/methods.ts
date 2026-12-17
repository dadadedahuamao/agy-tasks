/** 只读取数据的方法。其余方法会改动任务或启动执行，走另一个工具 */
export const READS = new Set(['snapshot', 'events', 'detail', 'image.thumb', 'image.read', 'folder.recent', 'folder.list', 'update.status'])
