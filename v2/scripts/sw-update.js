(function() {
  // Reloading a framed wiki on controllerchange would discard unsaved edits.
  if (!('serviceWorker' in navigator) || document.body?.dataset.page === 'frame') {
    return;
  }

  let promptElement = null;
  let isReloading = false;
  let currentRegistration = null;
  const observedRegistrations = new WeakSet();

  function ensurePrompt() {
    if (promptElement) {
      return promptElement;
    }

    const wrapper = document.createElement('div');
    wrapper.className = 'sw-update hidden';
    wrapper.append('A site update is available. ');
    const button = document.createElement('button');
    button.className = 'sw-update__button';
    button.textContent = 'Update now';
    wrapper.append(button);
    button.addEventListener('click', () => {
      if (!currentRegistration?.waiting) {
        return;
      }
      button.disabled = true;
      button.textContent = 'Updating...';
      currentRegistration.waiting.postMessage({ type: 'SKIP_WAITING' });
    });

    document.body.appendChild(wrapper);
    promptElement = wrapper;
    return promptElement;
  }

  function showPrompt(registration) {
    if (!registration?.waiting) {
      return;
    }
    currentRegistration = registration;
    ensurePrompt().classList.remove('hidden');
  }

  function monitorInstallingWorker(registration, worker) {
    if (!worker) {
      return;
    }

    worker.addEventListener('statechange', () => {
      if (worker.state === 'installed' && navigator.serviceWorker.controller) {
        showPrompt(registration);
      }
    });
  }

  function observeRegistration(registration) {
    if (!registration || observedRegistrations.has(registration)) {
      return;
    }

    observedRegistrations.add(registration);
    currentRegistration = registration;

    if (registration.waiting) {
      showPrompt(registration);
    }

    registration.addEventListener('updatefound', () => {
      monitorInstallingWorker(registration, registration.installing);
    });

    if (registration.installing) {
      monitorInstallingWorker(registration, registration.installing);
    }
  }

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (isReloading) {
      return;
    }
    isReloading = true;
    window.location.reload();
  });

  window.TiddlystowObserveServiceWorkerRegistration = observeRegistration;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      navigator.serviceWorker.getRegistration().then(observeRegistration);
    }, { once: true });
  } else {
    navigator.serviceWorker.getRegistration().then(observeRegistration);
  }
}());
