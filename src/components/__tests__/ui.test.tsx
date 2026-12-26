// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/App';

function installBrowserMocks() {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });

  if (typeof window.ResizeObserver === 'undefined') {
    class MockResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    Object.defineProperty(window, 'ResizeObserver', {
      writable: true,
      value: MockResizeObserver,
    });
  }

  if (typeof Element.prototype.scrollIntoView !== 'function') {
    Element.prototype.scrollIntoView = vi.fn();
  }
  if (typeof HTMLElement.prototype.scrollTo !== 'function') {
    HTMLElement.prototype.scrollTo = vi.fn();
  }
}

describe('use-my-pen v2 Apple Frosted Glass Studio UI', () => {
  beforeEach(() => {
    installBrowserMocks();
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders 《白露未晞》 with TipTap manuscript, red-pen annotations, and zero numeric score bars or rewrite buttons', async () => {
    render(<App />);

    expect(screen.getByText('白露未晞')).toBeTruthy();
    expect(screen.getByDisplayValue('第三章 渡口来信')).toBeTruthy();

    // Wait for TipTap ProseMirror + RedPenDecoration to mount
    await waitFor(() => {
      const editorEl = document.querySelector('.ProseMirror');
      expect(editorEl).toBeTruthy();
      expect(editorEl?.textContent).toContain('秋分过后的江风里已经带着铁锈味');
    });

    // Red-pen inline decoration mark renders inside live ProseMirror doc
    await waitFor(() => {
      const marks = document.querySelectorAll('.ProseMirror .red-mark');
      expect(marks.length).toBeGreaterThan(0);
    });

    // Anti-ghostwriting & v2 cuts verification: NO "一键改写" and NO numeric score cards
    expect(screen.queryByText(/一键改写/)).toBeNull();
    expect(screen.queryByText(/综合评分/)).toBeNull();
  });

  it('toggles Clean Paper mode via Cmd+\\ shortcut and button', async () => {
    render(<App />);

    await waitFor(() => {
      expect(document.querySelector('.prose-body')).toBeTruthy();
    });

    expect(document.querySelector('.prose-body.clean-paper')).toBeNull();

    fireEvent.keyDown(window, { key: '\\', metaKey: true });

    await waitFor(() => {
      expect(document.querySelector('.prose-body.clean-paper')).toBeTruthy();
    });

    // Toggle back off
    fireEvent.keyDown(window, { key: '\\', ctrlKey: true });
    await waitFor(() => {
      expect(document.querySelector('.prose-body.clean-paper')).toBeNull();
    });
  });

  it('switches sidebar views cleanly across 总纲, 资料库, and 灵感匣 with promote-to-chapter flow', async () => {
    render(<App />);

    // Open 总纲
    fireEvent.click(screen.getByRole('button', { name: '总纲' }));
    expect(screen.getByText('全书主干')).toBeTruthy();

    // Open 资料库 (no manual ASR checkboxes!)
    fireEvent.click(screen.getByRole('button', { name: /资料库/ }));
    expect(screen.getByText('沈砚')).toBeTruthy();
    expect(screen.getByText('周明远')).toBeTruthy();
    expect(screen.queryByRole('checkbox')).toBeNull();

    // Open 灵感匣 and promote first fragment to active chapter
    fireEvent.click(screen.getByRole('button', { name: /灵感匣/ }));
    expect(screen.getByText('随手口述与残句')).toBeTruthy();
    const promoteButtons = screen.getAllByRole('button', { name: '移入当前章' });
    expect(promoteButtons.length).toBeGreaterThan(0);

    fireEvent.click(promoteButtons[0]);

    // Returns cleanly to manuscript chapter with promoted paragraph appended
    await waitFor(() => {
      const editorEl = document.querySelector('.ProseMirror');
      expect(editorEl?.textContent).toContain('或许在第四章开头');
    });
  });

  it('opens Spotlight ⌘K research modal, runs a query, and saves result into 资料库', async () => {
    render(<App />);

    fireEvent.keyDown(window, { key: 'k', metaKey: true });

    const dialog = screen.getByRole('dialog', { name: '联网考据与资料检索' });
    expect(dialog.getAttribute('aria-hidden')).toBe('false');

    // Click quick prompt chip
    fireEvent.click(screen.getByRole('button', { name: '法租界宵禁警哨' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: '收入资料库' })).toBeTruthy();
    });

    // Verify no duplicated "演示" badge on Spotlight providerLabel
    const dialogText = dialog.textContent ?? '';
    expect(dialogText).not.toMatch(/演示.*演示/);

    fireEvent.click(screen.getByRole('button', { name: '收入资料库' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: '已收入资料库 ✓' })).toBeTruthy();
    });
  });

  it('opens Dynamic-Island Voice flow, finishes recording into 3-tier polishing sheet, and saves to 灵感匣', async () => {
    render(<App />);

    fireEvent.click(screen.getByRole('button', { name: '口述' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: '完成' })).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: '完成' }));

    await waitFor(() => {
      expect(screen.getByRole('tab', { name: '原话' })).toBeTruthy();
      expect(screen.getByRole('tab', { name: '书面' })).toBeTruthy();
      expect(screen.getByRole('tab', { name: '凝练' })).toBeTruthy();
    });

    // Switch tier and save to inbox
    fireEvent.click(screen.getByRole('tab', { name: '凝练' }));
    fireEvent.click(screen.getByRole('button', { name: '存灵感匣' }));

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: '存灵感匣' })).toBeNull();
      expect(document.querySelector('.voice-island.is-hidden')).toBeTruthy();
      expect(screen.getByRole('button', { name: /灵感匣.*3/ })).toBeTruthy();
    });
  });

  it('opens Settings & Vault modal with all 4 concise sections and properly filtered ASR vs text model dropdowns', async () => {
    render(<App />);

    await waitFor(() => {
      expect(document.querySelector('.ProseMirror')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: '设置与密钥' }));

    const modal = screen.getByRole('dialog', { name: '设置与密钥' });
    expect(modal.getAttribute('aria-hidden')).toBe('false');

    expect(screen.getByRole('button', { name: '外观与排版' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '模型与 API' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '审稿人设' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '云同步与密钥库' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '模型与 API' }));
    expect(screen.getByText('官方 BYOK API 密钥')).toBeTruthy();

    // ASR dropdown must ONLY list transcription models
    const asrSelect = screen.getByLabelText('语音识别模型') as HTMLSelectElement;
    const asrValues = Array.from(asrSelect.options).map((o) => o.value);
    expect(asrValues.length).toBeGreaterThan(0);
    expect(asrValues.every((v) => v.includes('transcribe'))).toBe(true);

    // Web research dropdown (Gemini default) must EXCLUDE transcription-only models
    const webSelect = screen.getByLabelText('联网考据模型') as HTMLSelectElement;
    const webValues = Array.from(webSelect.options).map((o) => o.value);
    expect(webValues.length).toBeGreaterThan(0);
    expect(webValues.some((v) => v.includes('transcribe'))).toBe(false);

    // Persona dropdown (Gemini / OpenAI) must EXCLUDE transcription-only models
    fireEvent.click(screen.getByRole('button', { name: '审稿人设' }));
    fireEvent.click(screen.getByRole('button', { name: '导演' }));
    const personaModelSelect = screen.getByLabelText('人设绑定模型') as HTMLSelectElement;
    const personaValues = Array.from(personaModelSelect.options).map((o) => o.value);
    expect(personaValues.length).toBeGreaterThan(0);
    expect(personaValues.some((v) => v.includes('transcribe'))).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: '云同步与密钥库' }));
    expect(screen.getByText('API Key 端到端加密同步')).toBeTruthy();
  });
});
