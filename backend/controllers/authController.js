const { z } = require("zod");
const { sendSession, clearCookies } = require("./sessionController");
const authService = require("../services/authService");

const email = z.string().trim().toLowerCase().pipe(z.email().max(254));
const password = z.string().min(12).max(128);

const registrationForm = z.strictObject({
  name: z.string().trim().min(2).max(80),
  email,
  password,
});
const loginForm = z.strictObject({ email, password });

async function register(req, res) {
  const result = registrationForm.safeParse(req.body);
  if (!result.success) {
    return res.status(422).json({
      error:
        "Provide only a name (2–80 characters), valid email and password (12–128 characters).",
    });
  }

  const { name, email, password } = result.data;
  await authService.register(name, email, password, req.app.locals.sendMail);
  res.status(202).json({
    message: "Check your inbox for verification if this is a new account.",
  });
}

async function login(req, res) {
  const result = loginForm.safeParse(req.body);
  if (!result.success) {
    return res
      .status(422)
      .json({ error: "Check your email and password format." });
  }

  const { email, password } = result.data;
  const session = await authService.login(email, password);
  if (!session) {
    return res.status(401).json({
      error: "Sign-in failed. Check your credentials and verify your email.",
    });
  }

  sendSession(res, session);
}

function me(req, res) {
  const { id, name, email, role } = req.user;
  res.json({ user: { id, name, email, role } });
}

const account = require("../services/accountService");
const emailForm = z.strictObject({ email });
const token = z.string().regex(/^[a-f0-9]{64}$/);
const verificationForm = z.strictObject({ token });
const resetForm = z.strictObject({ token, newPassword: password });
const changeForm = z.strictObject({
  currentPassword: password,
  newPassword: password,
});

async function resendVerification(req, res) {
  const result = emailForm.safeParse(req.body);
  if (!result.success)
    return res.status(422).json({ error: "Enter a valid email." });
  await account.sendVerification(result.data.email, req.app.locals.sendMail);
  res
    .status(202)
    .json({ message: "If verification is needed, check your inbox." });
}

async function verifyEmail(req, res) {
  const result = verificationForm.safeParse(req.body);
  if (!result.success)
    return res.status(422).json({ error: "Provide a verification token." });
  if (!(await account.verifyEmail(result.data.token))) {
    return res
      .status(400)
      .json({ error: "Invalid or expired verification token." });
  }
  res.sendStatus(204);
}

async function forgotPassword(req, res) {
  const result = emailForm.safeParse(req.body);
  if (!result.success)
    return res.status(422).json({ error: "Enter a valid email." });
  await account.forgotPassword(result.data.email, req.app.locals.sendMail);
  res
    .status(202)
    .json({ message: "If the account is eligible, check your inbox." });
}

async function resetPassword(req, res) {
  const result = resetForm.safeParse(req.body);
  if (!result.success)
    return res.status(422).json({
      error: "Provide a reset token and a password of 12–128 characters.",
    });
  const { token, newPassword } = result.data;
  if (!(await account.resetPassword(token, newPassword))) {
    return res.status(400).json({ error: "Invalid or expired reset token." });
  }
  res.sendStatus(204);
}

async function changePassword(req, res) {
  const result = changeForm.safeParse(req.body);
  if (
    !result.success ||
    result.data.currentPassword === result.data.newPassword
  ) {
    return res.status(422).json({
      error:
        "Provide your current password and a different new password of 12–128 characters.",
    });
  }
  const { currentPassword, newPassword } = result.data;
  if (!(await account.changePassword(req.user, currentPassword, newPassword))) {
    return res
      .status(401)
      .json({ error: "Cannot change password. Check your credentials." });
  }
  clearCookies(res);
  res.sendStatus(204);
}

module.exports = {
  register,
  login,
  me,
  resendVerification,
  verifyEmail,
  forgotPassword,
  resetPassword,
  changePassword,
};
