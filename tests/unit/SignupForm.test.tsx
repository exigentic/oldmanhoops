import { forwardRef, useImperativeHandle } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SignupForm as RealSignupForm } from "@/app/join/SignupForm";
import type { TurnstileWidgetProps, TurnstileWidgetHandle } from "@/app/_components/TurnstileWidget";

// Fake widget: buttons let tests emit a token or an error; reset() is recorded.
const mockReset = jest.fn();
jest.mock("@/app/_components/TurnstileWidget", () => ({
  TurnstileWidget: forwardRef<TurnstileWidgetHandle, TurnstileWidgetProps>(
    function FakeTurnstile({ siteKey, action, onToken, onError }, ref) {
      useImperativeHandle(ref, () => ({ reset: () => mockReset() }));
      return (
        <div data-testid="turnstile" data-sitekey={siteKey} data-action={action}>
          <button type="button" onClick={() => onToken("tok-123")}>
            emit token
          </button>
          <button type="button" onClick={() => onToken(null)}>
            expire token
          </button>
          <button type="button" onClick={() => onError()}>
            emit error
          </button>
        </div>
      );
    }
  ),
}));

const SITE_KEY = "1x00000000000000000000BB";

function SignupForm(props: { initialCode: string; signupCodeRequired: boolean }) {
  return <RealSignupForm {...props} turnstileSiteKey={SITE_KEY} />;
}

async function passBotCheck(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: /emit token/i }));
}

describe("SignupForm", () => {
  beforeEach(() => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true }),
    }) as jest.Mock;
  });

  beforeEach(() => {
    mockReset.mockReturnValue(true);
  });

  afterEach(() => {
    (global.fetch as jest.Mock).mockReset();
    mockReset.mockReset();
  });

  describe("bot check", () => {
    it("passes the site key and signup action to the widget", () => {
      render(<SignupForm initialCode="" signupCodeRequired={false} />);
      const widget = screen.getByTestId("turnstile");
      expect(widget).toHaveAttribute("data-sitekey", SITE_KEY);
      expect(widget).toHaveAttribute("data-action", "signup");
    });

    it("disables submit until the widget yields a token", async () => {
      const user = userEvent.setup();
      render(<SignupForm initialCode="" signupCodeRequired={false} />);
      expect(screen.getByRole("button", { name: /verifying/i })).toBeDisabled();
      await passBotCheck(user);
      expect(screen.getByRole("button", { name: /sign up/i })).toBeEnabled();
    });

    it("disables submit again when the token expires", async () => {
      const user = userEvent.setup();
      render(<SignupForm initialCode="" signupCodeRequired={false} />);
      await passBotCheck(user);
      await user.click(screen.getByRole("button", { name: /expire token/i }));
      expect(screen.getByRole("button", { name: /verifying/i })).toBeDisabled();
    });

    it("resets the widget after an error response", async () => {
      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: false,
        json: async () => ({ error: "Bot check failed. Please refresh and try again." }),
      });
      const user = userEvent.setup();
      render(<SignupForm initialCode="" signupCodeRequired={false} />);
      await user.type(screen.getByLabelText(/name/i), "X");
      await user.type(screen.getByLabelText(/email/i), "x@example.com");
      await passBotCheck(user);
      await user.click(screen.getByRole("button", { name: /sign up/i }));
      expect(await screen.findByText(/bot check failed/i)).toBeInTheDocument();
      expect(mockReset).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("button", { name: /verifying/i })).toBeDisabled();
    });

    it("resets the widget and shows an error when the request throws", async () => {
      (global.fetch as jest.Mock).mockRejectedValueOnce(new TypeError("Failed to fetch"));
      const user = userEvent.setup();
      render(<SignupForm initialCode="" signupCodeRequired={false} />);
      await user.type(screen.getByLabelText(/name/i), "X");
      await user.type(screen.getByLabelText(/email/i), "x@example.com");
      await passBotCheck(user);
      await user.click(screen.getByRole("button", { name: /sign up/i }));
      expect(await screen.findByRole("alert")).toHaveTextContent(/signup failed/i);
      expect(mockReset).toHaveBeenCalledTimes(1);
    });

    it("clears the widget error once a token arrives", async () => {
      const user = userEvent.setup();
      render(<SignupForm initialCode="" signupCodeRequired={false} />);
      await user.click(screen.getByRole("button", { name: /emit error/i }));
      expect(screen.getByRole("alert")).toBeInTheDocument();
      await passBotCheck(user);
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: /sign up/i })).toBeEnabled();
    });

    it("tells the user to refresh when the widget cannot be reset", async () => {
      mockReset.mockReturnValue(false);
      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: false,
        json: async () => ({ error: "Bot check failed. Please refresh and try again." }),
      });
      const user = userEvent.setup();
      render(<SignupForm initialCode="" signupCodeRequired={false} />);
      await user.type(screen.getByLabelText(/name/i), "X");
      await user.type(screen.getByLabelText(/email/i), "x@example.com");
      await passBotCheck(user);
      await user.click(screen.getByRole("button", { name: /sign up/i }));
      expect(await screen.findByText(/bot check couldn.t load/i)).toBeInTheDocument();
    });

    it("shows a message when the widget errors", async () => {
      const user = userEvent.setup();
      render(<SignupForm initialCode="" signupCodeRequired={false} />);
      await user.click(screen.getByRole("button", { name: /emit error/i }));
      expect(screen.getByRole("alert")).toHaveTextContent(/bot check couldn.t load/i);
      expect(screen.getByRole("button", { name: /verifying/i })).toBeDisabled();
    });
  });

  describe("when signup code is required", () => {
    it("renders name, email, and code inputs", () => {
      render(<SignupForm initialCode="" signupCodeRequired={true} />);
      expect(screen.getByLabelText(/name/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/email/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/access code/i)).toBeInTheDocument();
    });

    it("turns off auto-capitalize, autocorrect and spellcheck on the access code", () => {
      render(<SignupForm initialCode="" signupCodeRequired={true} />);
      const input = screen.getByLabelText(/access code/i);
      expect(input).toHaveAttribute("autocapitalize", "none");
      expect(input).toHaveAttribute("autocorrect", "off");
      expect(input).toHaveAttribute("spellcheck", "false");
    });

    it("pre-fills the access code from props", () => {
      render(<SignupForm initialCode="prefilled-code" signupCodeRequired={true} />);
      expect(screen.getByLabelText(/access code/i)).toHaveValue("prefilled-code");
    });

    it("submits the form and shows a success message", async () => {
      const user = userEvent.setup();
      render(<SignupForm initialCode="" signupCodeRequired={true} />);
      await user.type(screen.getByLabelText(/name/i), "New Player");
      await user.type(screen.getByLabelText(/email/i), "new@example.com");
      await user.type(screen.getByLabelText(/access code/i), "the-code");
      await passBotCheck(user);
      await user.click(screen.getByRole("button", { name: /sign up/i }));
      expect(await screen.findByText(/check your email/i)).toBeInTheDocument();
      const [, init] = (global.fetch as jest.Mock).mock.calls[0];
      expect(JSON.parse(init.body)).toEqual({
        name: "New Player",
        email: "new@example.com",
        code: "the-code",
        turnstileToken: "tok-123",
      });
    });

    it("shows an error message when the API returns an error", async () => {
      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: false,
        json: async () => ({ error: "Invalid signup code" }),
      });
      const user = userEvent.setup();
      render(<SignupForm initialCode="" signupCodeRequired={true} />);
      await user.type(screen.getByLabelText(/name/i), "X");
      await user.type(screen.getByLabelText(/email/i), "x@example.com");
      await user.type(screen.getByLabelText(/access code/i), "wrong");
      await passBotCheck(user);
      await user.click(screen.getByRole("button", { name: /sign up/i }));
      expect(await screen.findByText(/invalid signup code/i)).toBeInTheDocument();
    });

    it("renders an optional phone input", () => {
      render(<SignupForm initialCode="" signupCodeRequired={true} />);
      expect(screen.getByLabelText(/phone/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/phone/i)).not.toBeRequired();
    });

    it("omits phone from the request body when left blank", async () => {
      const user = userEvent.setup();
      render(<SignupForm initialCode="" signupCodeRequired={true} />);
      await user.type(screen.getByLabelText(/name/i), "No Phone");
      await user.type(screen.getByLabelText(/email/i), "nop@example.com");
      await user.type(screen.getByLabelText(/access code/i), "the-code");
      await passBotCheck(user);
      await user.click(screen.getByRole("button", { name: /sign up/i }));
      const call = (global.fetch as jest.Mock).mock.calls.find(
        (c) => c[0] === "/api/auth/signup"
      );
      expect(call).toBeDefined();
      const sent = JSON.parse(call![1].body);
      expect(sent).not.toHaveProperty("phone");
    });

    it("includes the raw phone string in the request body when filled", async () => {
      const user = userEvent.setup();
      render(<SignupForm initialCode="" signupCodeRequired={true} />);
      await user.type(screen.getByLabelText(/name/i), "With Phone");
      await user.type(screen.getByLabelText(/email/i), "wp@example.com");
      await user.type(screen.getByLabelText(/phone/i), "(555) 123-4567");
      await user.type(screen.getByLabelText(/access code/i), "the-code");
      await passBotCheck(user);
      await user.click(screen.getByRole("button", { name: /sign up/i }));
      const call = (global.fetch as jest.Mock).mock.calls.find(
        (c) => c[0] === "/api/auth/signup"
      );
      expect(call).toBeDefined();
      const sent = JSON.parse(call![1].body);
      expect(sent.phone).toBe("(555) 123-4567");
    });
  });

  describe("when signup code is not required", () => {
    it("does not render an access-code input", () => {
      render(<SignupForm initialCode="" signupCodeRequired={false} />);
      expect(screen.getByLabelText(/name/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/email/i)).toBeInTheDocument();
      expect(screen.queryByLabelText(/access code/i)).not.toBeInTheDocument();
    });

    it("ignores a prefilled initialCode and omits code from the request body", async () => {
      const user = userEvent.setup();
      render(
        <SignupForm initialCode="should-be-ignored" signupCodeRequired={false} />
      );
      await user.type(screen.getByLabelText(/name/i), "Open Player");
      await user.type(screen.getByLabelText(/email/i), "open@example.com");
      await passBotCheck(user);
      await user.click(screen.getByRole("button", { name: /sign up/i }));
      expect(await screen.findByText(/check your email/i)).toBeInTheDocument();
      const [, init] = (global.fetch as jest.Mock).mock.calls[0];
      expect(JSON.parse(init.body)).toEqual({
        name: "Open Player",
        email: "open@example.com",
        turnstileToken: "tok-123",
      });
    });
  });
});
