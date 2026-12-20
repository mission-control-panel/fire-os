export interface ModalButton {
  label: string;
  onClick: () => void;
  isPrimary?: boolean;
}

let modalContainer: HTMLDialogElement | null = null;

export function initModalContainer(): void {
  if (modalContainer) return;

  modalContainer = document.createElement('dialog');
  modalContainer.id = 'modal-container';
  modalContainer.className = 'modal-dialog';
  modalContainer.addEventListener('click', (event) => {
    if (event.target === modalContainer) closeModal();
  });
  document.body.appendChild(modalContainer);
}

export function createModal(
  title: string,
  content: string,
  buttons: ModalButton[] = [],
  options: { html?: boolean } = {},
): HTMLElement {
  if (!modalContainer) initModalContainer();

  const dialog = modalContainer!;
  const titleId = 'modal-title';
  dialog.setAttribute('aria-labelledby', titleId);
  dialog.innerHTML = `
    <div class="modal-content">
      <button class="modal-close" type="button" aria-label="Close dialog"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" stroke-linecap="round"/></svg></button>
      <h2 class="modal-title" id="${titleId}"></h2>
      <div class="modal-body"></div>
      <div class="modal-actions"></div>
    </div>
  `;
  dialog.querySelector('.modal-title')!.textContent = title;
  // Content is escaped unless the caller explicitly opts into raw HTML.
  const body = dialog.querySelector('.modal-body')!;
  if (options.html) {
    body.innerHTML = content;
  } else {
    body.textContent = content;
  }
  dialog.querySelector('.modal-close')!.addEventListener('click', closeModal);

  const actions = dialog.querySelector('.modal-actions')!;
  for (const definition of buttons) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = definition.label;
    button.className = `modal-button${definition.isPrimary ? ' modal-button-primary' : ''}`;
    button.addEventListener('click', definition.onClick);
    actions.appendChild(button);
  }

  if (!dialog.open) dialog.showModal();
  dialog.querySelector<HTMLButtonElement>('.modal-close')?.focus();
  return dialog;
}

export function closeModal(): void {
  if (modalContainer?.open) modalContainer.close();
}

export function isModalVisible(): boolean {
  return modalContainer?.open ?? false;
}
