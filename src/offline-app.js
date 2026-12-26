export function manageOfflineApp({ install, update, status, canUpdate, beginUpdate, cancelUpdate }) {
  const service = navigator.serviceWorker;
  let registration;
  let installPrompt;
  let activating = false;
  let updateTimer;
  const setStatus = text => {
    status.hidden = false;
    status.textContent = text;
  };
  const refresh = () => {
    update.hidden = !registration?.waiting && !activating;
    update.disabled = activating || !canUpdate();
    update.textContent = activating ? '更新中' : '更新';
  };

  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    installPrompt = event;
    install.hidden = false;
  });
  window.addEventListener('appinstalled', () => {
    installPrompt = null;
    install.hidden = true;
  });
  install.addEventListener('click', async () => {
    const unused = installPrompt;
    if (!unused) return;
    installPrompt = null;
    install.hidden = true;
    try { await unused.prompt(); } catch { /* The browser still offers its native install menu. */ }
  });

  if (!service || !window.isSecureContext) {
    setStatus('使用 HTTPS 或本机地址打开可准备离线资源。');
    return { refresh };
  }

  const ready = () => setStatus('离线游玩已就绪。练习、双人和人机对局可以断网继续。');
  const downloadFailed = () => {
    if (!service.controller) setStatus('离线资源下载未完成。联网后重新打开可重试。');
  };
  if (service.controller) ready();
  else setStatus('正在准备离线游玩资源…');

  function stopUpdate() {
    clearTimeout(updateTimer);
    activating = false;
    cancelUpdate();
    setStatus('新版切换暂未完成。可以继续对局，稍后重试。');
    refresh();
  }

  update.addEventListener('click', () => {
    const worker = registration?.waiting;
    if (!worker || activating || !canUpdate()) return;
    if (!beginUpdate()) {
      setStatus('当前对局的存档未能写入。可继续游玩，恢复存档后再更新。');
      return;
    }
    activating = true;
    refresh();
    updateTimer = setTimeout(stopUpdate, 8000);
    try { worker.postMessage({ type: 'activate-release' }); } catch { stopUpdate(); }
  });

  service.addEventListener('controllerchange', () => {
    if (activating) {
      clearTimeout(updateTimer);
      window.location.reload();
    } else {
      ready();
      refresh();
    }
  });

  service.register(new URL('./sw.js', document.baseURI), { updateViaCache: 'none' }).then(result => {
    registration = result;
    const watchInstall = () => {
      const worker = registration.installing;
      worker?.addEventListener('statechange', () => {
        if (worker.state === 'redundant') downloadFailed();
        refresh();
      });
    };
    registration.addEventListener('updatefound', watchInstall);
    watchInstall();
    refresh();
    service.ready.then(ready);
    const checkForUpdate = () => registration.update().catch(() => {});
    if (service.controller) checkForUpdate();
    window.addEventListener('online', checkForUpdate);
  }).catch(downloadFailed);

  return { refresh };
}
