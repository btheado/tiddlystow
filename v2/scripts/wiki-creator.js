const statusMessage = document.getElementById('status-message');

function showStatus(message, type) {
  statusMessage.textContent = message;
  statusMessage.className = type;
  statusMessage.style.display = 'block';
}

async function createWiki(source) {
  showStatus('Loading wiki…', 'loading');
  try {
    let body = source;
    if (typeof source === 'string') {
      const template = await fetch(source);
      if (!template.ok) throw new Error('Template request failed (' + template.status + ')');
      body = await template.blob();
    }
    const response = await fetch(location.href, {
      method: 'PUT',
      headers: { 'If-None-Match': '*' },
      body
    });
    if (response.status === 412) throw new Error('This path is now in use. Reload to open it.');
    if (!response.ok) throw new Error('Save failed (' + response.status + ')');
    location.reload();
  } catch (error) {
    showStatus(error.message, 'error');
  }
}

for (const button of document.querySelectorAll('button[data-url]')) {
  button.onclick = () => createWiki(button.dataset.url);
}
document.getElementById('customTemplate').onsubmit = event => {
  event.preventDefault();
  createWiki(document.getElementById('templateUrlInput').value);
};
document.getElementById('fileInput').onchange = event => {
  const file = event.target.files[0];
  if (file) createWiki(file);
  event.target.value = '';
};
