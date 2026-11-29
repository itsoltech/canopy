type FocusRequest = {
  activation: Event;
  listeners: AbortController;
  arrived: boolean;
};

/** Hands focus from the sidebar link to the editable composer for that navigation only. */
export class NewThreadComposerFocus {
  #activations = new WeakSet<Event>();
  #request: FocusRequest | undefined;
  #editor: (() => void) | undefined;
  fromSidebar = false;

  activate(activation: Event, events: EventTarget, restoredFocus: (event: Event) => boolean) {
    this.#cancel(this.#request);
    this.#activations.add(activation);
    const listeners = new AbortController();
    const request = { activation, listeners, arrived: false };
    this.#request = request;

    const cancel = () => this.#cancel(request);
    const capture = { capture: true, signal: listeners.signal };
    events.addEventListener("pointerdown", cancel, capture);
    events.addEventListener("blur", cancel, { signal: listeners.signal });
    events.addEventListener(
      "focusin",
      (event) => {
        if (!restoredFocus(event)) cancel();
      },
      capture,
    );
  }

  navigate(activation: Event | undefined, complete: Promise<void>) {
    this.fromSidebar = activation !== undefined && this.#activations.has(activation);
    const request = this.#request;

    if (!request) return;

    if (request.activation !== activation) {
      if (request.arrived) this.#cancel(request);

      return;
    }

    void complete.then(
      () => {
        if (this.#request !== request) return;
        request.arrived = true;
        this.#focus();
      },
      () => this.#cancel(request),
    );
  }

  bind(editor: () => void) {
    this.#editor = editor;
    this.#focus();

    return () => {
      if (this.#editor === editor) this.#editor = undefined;
    };
  }

  #focus() {
    const request = this.#request;
    const editor = this.#editor;

    if (!request?.arrived || !editor) return;
    this.#cancel(request);
    editor();
  }

  #cancel(request: FocusRequest | undefined) {
    if (!request || this.#request !== request) return;
    this.#request = undefined;
    request.listeners.abort();
  }
}

export const newThreadComposerFocus = new NewThreadComposerFocus();
