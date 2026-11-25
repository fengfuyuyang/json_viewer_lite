'use strict';

const buttons = Array.from(document.querySelectorAll('[data-mode]'));
const error = document.getElementById('popup-error');

function showLaunchError(message) {
  error.textContent = message;
  error.hidden = false;
  buttons.forEach(button => { button.disabled = false; });
}

buttons.forEach((button) => {
  button.addEventListener('click', () => {
    buttons.forEach(item => { item.disabled = true; });
    error.hidden = true;
    try {
      const url = chrome.runtime.getURL(`viewer.html?mode=${button.dataset.mode}`);
      chrome.tabs.create({ url }, () => {
        const failure = chrome.runtime.lastError;
        if (failure) {
          showLaunchError(`打开页面失败：${failure.message}`);
          return;
        }
        window.close();
      });
    } catch (e) {
      showLaunchError(`打开页面失败：${e.message}`);
    }
  });
});
