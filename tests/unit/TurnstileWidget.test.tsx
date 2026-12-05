import { createRef, StrictMode } from "react";
import { act, render } from "@testing-library/react";
import {
  TurnstileWidget,
  type TurnstileWidgetHandle,
} from "@/app/_components/TurnstileWidget";

// next/script does not load anything in jsdom. The stub records its props so
// tests can fire onReady / onError the way the real loader would.
type ScriptProps = { onReady?: () => void; onError?: () => void };
const mockScriptProps: { current: ScriptProps } = { current: {} };
jest.mock("next/script", () => ({
  __esModule: true,
  default: (props: ScriptProps) => {
    mockScriptProps.current = props;
    return null;
  },
}));

type RenderOpts = Parameters<TurnstileApi["render"]>[1];

function installFakeTurnstile() {
  let counter = 0;
  const fake = {
    render: jest.fn((_el: HTMLElement | string, _opts: RenderOpts) => `w${++counter}`),
    reset: jest.fn(),
    remove: jest.fn(),
  };
  window.turnstile = fake;
  return fake;
}

function lastOpts(fake: ReturnType<typeof installFakeTurnstile>): RenderOpts {
  return fake.render.mock.calls[fake.render.mock.calls.length - 1][1];
}

afterEach(() => {
  delete window.turnstile;
});

describe("TurnstileWidget", () => {
  it("renders with site key, action and interaction-only appearance", () => {
    const fake = installFakeTurnstile();
    render(<TurnstileWidget siteKey="key" action="signup" onToken={jest.fn()} onError={jest.fn()} />);
    expect(fake.render).toHaveBeenCalledTimes(1);
    expect(lastOpts(fake)).toMatchObject({
      sitekey: "key",
      action: "signup",
      appearance: "interaction-only",
      "refresh-expired": "auto",
    });
  });

  it("waits for the script's onReady when turnstile was not loaded at mount", () => {
    const props = { siteKey: "key", action: "signup", onToken: jest.fn(), onError: jest.fn() };
    const { rerender } = render(<TurnstileWidget {...props} />);
    // Script arrives later, but onReady never fired (next/script is stubbed).
    const fake = installFakeTurnstile();
    rerender(<TurnstileWidget {...props} />);
    expect(fake.render).not.toHaveBeenCalled();

    act(() => mockScriptProps.current.onReady!());
    expect(fake.render).toHaveBeenCalledTimes(1);
  });

  it("reports an error when the script fails to load", () => {
    const onError = jest.fn();
    render(<TurnstileWidget siteKey="key" action="signup" onToken={jest.fn()} onError={onError} />);
    act(() => mockScriptProps.current.onError!());
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it("reset() returns false when no widget is rendered", () => {
    const ref = createRef<TurnstileWidgetHandle>();
    render(
      <TurnstileWidget ref={ref} siteKey="key" action="signup" onToken={jest.fn()} onError={jest.fn()} />
    );
    expect(ref.current!.reset()).toBe(false);
  });

  it("forwards tokens and clears them on expiry, timeout and error", () => {
    const fake = installFakeTurnstile();
    const onToken = jest.fn();
    const onError = jest.fn();
    render(<TurnstileWidget siteKey="key" action="signup" onToken={onToken} onError={onError} />);
    const opts = lastOpts(fake);

    act(() => opts.callback!("tok"));
    expect(onToken).toHaveBeenLastCalledWith("tok");
    act(() => opts["expired-callback"]!());
    expect(onToken).toHaveBeenLastCalledWith(null);
    act(() => opts.callback!("tok2"));
    act(() => opts["timeout-callback"]!());
    expect(onToken).toHaveBeenLastCalledWith(null);
    act(() => opts["error-callback"]!("300010"));
    expect(onToken).toHaveBeenLastCalledWith(null);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it("reset() resets the rendered widget", () => {
    const fake = installFakeTurnstile();
    const ref = createRef<TurnstileWidgetHandle>();
    render(
      <TurnstileWidget ref={ref} siteKey="key" action="signup" onToken={jest.fn()} onError={jest.fn()} />
    );
    expect(ref.current!.reset()).toBe(true);
    expect(fake.reset).toHaveBeenCalledWith("w1");
  });

  it("removes the widget on unmount", () => {
    const fake = installFakeTurnstile();
    const { unmount } = render(
      <TurnstileWidget siteKey="key" action="signup" onToken={jest.fn()} onError={jest.fn()} />
    );
    unmount();
    expect(fake.remove).toHaveBeenCalledWith("w1");
  });

  it("leaves exactly one live widget under StrictMode double mount", () => {
    const fake = installFakeTurnstile();
    const ref = createRef<TurnstileWidgetHandle>();
    render(
      <StrictMode>
        <TurnstileWidget ref={ref} siteKey="key" action="signup" onToken={jest.fn()} onError={jest.fn()} />
      </StrictMode>
    );
    const rendered = fake.render.mock.results.map((r) => r.value);
    const removed = fake.remove.mock.calls.map((c) => c[0]);
    const live = rendered.filter((id) => !removed.includes(id));
    expect(live).toHaveLength(1);
    ref.current!.reset();
    expect(fake.reset).toHaveBeenCalledWith(live[0]);
  });
});
