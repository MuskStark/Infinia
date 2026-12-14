import { app } from 'electron'

// Single instance (spec S-20 R5, E3): a second instance exits immediately
// (exit code 0) and the running instance focuses its main window.

export function acquireSingleInstanceLock(onSecondInstance: () => void): boolean {
  const gotLock = app.requestSingleInstanceLock()
  if (gotLock) {
    app.on('second-instance', onSecondInstance)
  }
  return gotLock
}
