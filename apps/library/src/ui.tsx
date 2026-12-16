import { useCopy } from "./libraryCopy";
import { X } from "lucide-react";
import { type ReactNode, useLayoutEffect, useRef } from "react";

export function Dialog({
  title,
  close,
  children,
  variant = "",
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  variant?: string;
}) {
  const { copy } = useCopy();
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      aria-label={title}
      ref={ref}
      className={variant}
      onCancel={(event) => {
        event.stopPropagation();
        close();
      }}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div className="dialog-body">
        <button type="button" className="round close" aria-label={copy.close} onClick={close}>
          <X />
        </button>
        {children}
      </div>
    </dialog>
  );
}

export function Discord() {
  return <span className="discord" aria-hidden="true" />;
}

export function Tomori() {
  return <span className="tomori" aria-hidden="true" />;
}

export function inline(template: string, value: ReactNode) {
  const [before, after] = template.split("{value}");
  return (
    <>
      {before}
      {value}
      {after}
    </>
  );
}

export function toggle<T>(list: T[], item: T) {
  return list.includes(item) ? list.filter((x) => x !== item) : [...list, item];
}
