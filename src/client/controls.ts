import { InputBit } from '../shared/types.js';

const KEY_TO_BIT: Record<string, number> = {
  KeyA: InputBit.LEFT,
  ArrowLeft: InputBit.LEFT,
  KeyD: InputBit.RIGHT,
  ArrowRight: InputBit.RIGHT,
  KeyW: InputBit.JUMP,
  ArrowUp: InputBit.JUMP,
  Space: InputBit.JUMP,
  KeyJ: InputBit.ATTACK,
  KeyK: InputBit.BLOCK,
  KeyL: InputBit.DODGE,
  ShiftLeft: InputBit.DODGE,
  ShiftRight: InputBit.DODGE,
  KeyU: InputBit.SKILL,
  KeyI: InputBit.ULT,
};

export class TouchControls {
  private enabled = false;
  private dpadPointerId: number | null = null;
  private dpadBit = 0;
  private actionPointers = new Map<number, { bit: number; el: HTMLElement }>();
  private keyBits = new Set<number>();
  private lastEmittedMask = 0;

  private dpadZone: HTMLElement;
  private btnLeft: HTMLElement;
  private btnRight: HTMLElement;
  private actionButtons: HTMLElement[];

  constructor(
    private onChange: (mask: number) => void,
    private onFirstInteract: () => void,
  ) {
    this.dpadZone = document.getElementById('dpad-zone')!;
    this.btnLeft = document.getElementById('btn-left')!;
    this.btnRight = document.getElementById('btn-right')!;
    this.actionButtons = Array.from(
      document.querySelectorAll<HTMLElement>('.act-btn'),
    );

    this.bindDpad();
    this.bindActionButtons();
    this.bindKeyboard();

    window.addEventListener('blur', () => this.clearAll());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.clearAll();
    });
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.clearAll();
    }
  }

  public clearAll(): void {
    this.dpadPointerId = null;
    this.dpadBit = 0;
    this.btnLeft.classList.remove('active');
    this.btnRight.classList.remove('active');

    for (const { el } of this.actionPointers.values()) {
      el.classList.remove('active');
    }
    this.actionPointers.clear();
    this.keyBits.clear();
    this.emitIfChanged();
  }

  private bindDpad(): void {
    const updateFromClientX = (clientX: number) => {
      const rect = this.dpadZone.getBoundingClientRect();
      const mid = rect.left + rect.width * 0.5;
      if (clientX < mid) {
        this.dpadBit = InputBit.LEFT;
        this.btnLeft.classList.add('active');
        this.btnRight.classList.remove('active');
      } else {
        this.dpadBit = InputBit.RIGHT;
        this.btnRight.classList.add('active');
        this.btnLeft.classList.remove('active');
      }
      this.emitIfChanged();
    };

    this.dpadZone.addEventListener('pointerdown', (e) => {
      if (!this.enabled) return;
      e.preventDefault();
      this.onFirstInteract();
      this.dpadPointerId = e.pointerId;
      try {
        this.dpadZone.setPointerCapture(e.pointerId);
      } catch {
        // ignore if unsupported
      }
      updateFromClientX(e.clientX);
    });

    this.dpadZone.addEventListener('pointermove', (e) => {
      if (!this.enabled || e.pointerId !== this.dpadPointerId) return;
      e.preventDefault();
      updateFromClientX(e.clientX);
    });

    const releaseDpad = (e: PointerEvent) => {
      if (e.pointerId !== this.dpadPointerId) return;
      this.dpadPointerId = null;
      this.dpadBit = 0;
      this.btnLeft.classList.remove('active');
      this.btnRight.classList.remove('active');
      this.emitIfChanged();
    };

    this.dpadZone.addEventListener('pointerup', releaseDpad);
    this.dpadZone.addEventListener('pointercancel', releaseDpad);
  }

  private bindActionButtons(): void {
    for (const btn of this.actionButtons) {
      const bit = Number(btn.dataset.bit || 0);
      if (!bit) continue;

      btn.addEventListener('pointerdown', (e) => {
        if (!this.enabled) return;
        e.preventDefault();
        this.onFirstInteract();
        this.actionPointers.set(e.pointerId, { bit, el: btn });
        btn.classList.add('active');
        try {
          btn.setPointerCapture(e.pointerId);
        } catch {
          // ignore
        }
        this.emitIfChanged();
      });

      const releaseBtn = (e: PointerEvent) => {
        const entry = this.actionPointers.get(e.pointerId);
        if (!entry) return;
        entry.el.classList.remove('active');
        this.actionPointers.delete(e.pointerId);
        this.emitIfChanged();
      };

      btn.addEventListener('pointerup', releaseBtn);
      btn.addEventListener('pointercancel', releaseBtn);
    }
  }

  private bindKeyboard(): void {
    window.addEventListener('keydown', (e) => {
      if (!this.enabled) return;
      const bit = KEY_TO_BIT[e.code];
      if (!bit) return;
      if (document.activeElement instanceof HTMLInputElement) return;
      e.preventDefault();
      this.onFirstInteract();
      if (!this.keyBits.has(bit)) {
        this.keyBits.add(bit);
        this.emitIfChanged();
      }
    });

    window.addEventListener('keyup', (e) => {
      const bit = KEY_TO_BIT[e.code];
      if (!bit) return;
      if (this.keyBits.delete(bit)) {
        this.emitIfChanged();
      }
    });
  }

  private emitIfChanged(): void {
    let mask = this.dpadBit;
    for (const { bit } of this.actionPointers.values()) {
      mask |= bit;
    }
    for (const bit of this.keyBits) {
      mask |= bit;
    }

    if (mask !== this.lastEmittedMask) {
      this.lastEmittedMask = mask;
      this.onChange(mask);
    }
  }
}
