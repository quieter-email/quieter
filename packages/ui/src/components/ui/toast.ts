"use client";

import { Toast } from "@base-ui/react/toast";
import type { ReactNode } from "react";

export type ToastData = { animateOnUpdate?: boolean };

export const toastManager = Toast.createToastManager<ToastData>();

export const DEFAULT_TOAST_TIMEOUT = 4000;

type ToastType =
  | "default"
  | "success"
  | "error"
  | "warning"
  | "info"
  | "loading";

export type ToastAction = {
  disabled?: boolean;
  label: ReactNode;
  onClick: () => void;
};

export type ToastOptions = {
  action?: ToastAction;
  animateOnUpdate?: boolean;
  description?: ReactNode;
  duration?: number;
  id?: string;
  onClose?: () => void;
};

type PromiseMessage<T> =
  | string
  | ToastOptions
  | ((value: T) => string | ToastOptions);

type PromiseOptions<T> = {
  error: PromiseMessage<unknown>;
  loading: string | ToastOptions;
  success: PromiseMessage<T>;
};

const toastIdFor = (
  type: ToastType,
  title: ReactNode,
  description?: ReactNode
) => {
  const titleKey = typeof title === "string" ? title : "node";
  const descriptionKey =
    typeof description === "string" ? `:${description}` : "";
  return `toast:${type}:${titleKey}${descriptionKey}`;
};

const toAddOptions = (
  type: ToastType,
  title: ReactNode,
  options: ToastOptions = {}
) => ({
  actionProps: options.action && {
    children: options.action.label,
    disabled: options.action.disabled,
    onClick: options.action.onClick,
  },
  data: { animateOnUpdate: options.animateOnUpdate },
  description: options.description,
  id: options.id ?? toastIdFor(type, title, options.description),
  onClose: options.onClose,
  timeout:
    type === "loading"
      ? (options.duration ?? 0)
      : (options.duration ?? DEFAULT_TOAST_TIMEOUT),
  title,
  type,
});

const toUpdateOptions = (options: string | ToastOptions) => {
  if (typeof options === "string") {
    return { timeout: DEFAULT_TOAST_TIMEOUT, title: options };
  }

  return {
    actionProps: options.action && {
      children: options.action.label,
      disabled: options.action.disabled,
      onClick: options.action.onClick,
    },
    data: { animateOnUpdate: options.animateOnUpdate },
    description: options.description,
    onClose: options.onClose,
    timeout: options.duration ?? DEFAULT_TOAST_TIMEOUT,
  };
};

const resolvePromiseMessage = <T>(message: PromiseMessage<T>) => {
  if (typeof message === "function") {
    return (value: T) => toUpdateOptions(message(value));
  }

  return toUpdateOptions(message);
};

const showToast = (type: ToastType, title: ReactNode, options?: ToastOptions) =>
  toastManager.add(toAddOptions(type, title, options));

const toastFn = (title: ReactNode, options?: ToastOptions) =>
  showToast("default", title, options);

export const toast = Object.assign(toastFn, {
  dismiss: (id?: string) => {
    toastManager.close(id);
  },
  error: (title: ReactNode, options?: ToastOptions) =>
    showToast("error", title, options),
  info: (title: ReactNode, options?: ToastOptions) =>
    showToast("info", title, options),
  loading: (title: ReactNode, options?: ToastOptions) =>
    showToast("loading", title, options),
  message: (title: ReactNode, options?: ToastOptions) =>
    showToast("default", title, options),
  promise: async <T>(promiseValue: Promise<T>, options: PromiseOptions<T>) =>
    await toastManager.promise(promiseValue, {
      error: resolvePromiseMessage(options.error),
      loading: { ...toUpdateOptions(options.loading), timeout: 0 },
      success: resolvePromiseMessage(options.success),
    }),
  success: (title: ReactNode, options?: ToastOptions) =>
    showToast("success", title, options),
  warning: (title: ReactNode, options?: ToastOptions) =>
    showToast("warning", title, options),
});
