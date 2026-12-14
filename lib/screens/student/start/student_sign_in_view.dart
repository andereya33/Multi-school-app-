import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';

import '../../../core/errors/app_failure.dart';
import '../../../core/router/app_routes.dart';
import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_typography.dart';
import '../../../providers/auth_provider.dart';
import '../../../widgets/common/auth_scaffold.dart';
import '../../../widgets/common/google_sign_in_button.dart';
import '../../../widgets/forms/app_text_field.dart';

/// Student sign-in: Google, or email and password (or a new email account).
/// No student number here: it comes after sign-in, on the claim step.
class StudentSignInView extends StatefulWidget {
  const StudentSignInView({super.key});

  @override
  State<StudentSignInView> createState() => _StudentSignInViewState();
}

class _StudentSignInViewState extends State<StudentSignInView> {
  final _formKey = GlobalKey<FormState>();
  final _email = TextEditingController();
  final _password = TextEditingController();
  final _confirm = TextEditingController();
  bool _creating = false;
  bool _busy = false;

  @override
  void dispose() {
    _email.dispose();
    _password.dispose();
    _confirm.dispose();
    super.dispose();
  }

  Future<void> _run(Future<void> Function(AuthProvider auth) action) async {
    setState(() => _busy = true);
    try {
      await action(context.read<AuthProvider>());
    } on AppFailure catch (_) {
      // Already in lastError.
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _submit() async {
    if (!_formKey.currentState!.validate()) return;
    final email = _email.text.trim();
    final password = _password.text;
    await _run(
      (auth) => _creating
          ? auth.registerStudentAccount(email: email, password: password)
          : auth.signIn(
              email: email,
              password: password,
              door: LoginDoor.student,
            ),
    );
  }

  Future<void> _forgotPassword() async {
    final email = _email.text.trim();
    final messenger = ScaffoldMessenger.of(context);
    if (!email.contains('@')) {
      messenger.showSnackBar(
        const SnackBar(content: Text('Enter your email above first.')),
      );
      return;
    }
    try {
      await context.read<AuthProvider>().sendPasswordReset(email);
      messenger.showSnackBar(
        const SnackBar(
          content: Text(
            'If an account exists for that email, a reset link is on its way.',
          ),
        ),
      );
    } on AppFailure catch (e) {
      messenger.showSnackBar(SnackBar(content: Text(e.message)));
    }
  }

  @override
  Widget build(BuildContext context) {
    final auth = context.watch<AuthProvider>();
    final isBusy = _busy || auth.isResolving;

    return AuthScaffold(
      title: 'School App Student Access',
      child: Form(
        key: _formKey,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              _creating ? 'Create your student account' : 'Student sign in',
              textAlign: TextAlign.center,
              style: AppTypography.heading3(context).copyWith(color: Colors.white),
            ),
            const SizedBox(height: 24),
            AppTextField(
              controller: _email,
              label: 'Email',
              keyboardType: TextInputType.emailAddress,
              validator: (v) =>
                  (v == null || !v.contains('@')) ? 'Enter a valid email' : null,
            ),
            const SizedBox(height: 16),
            AppTextField(
              controller: _password,
              label: 'Password',
              obscureText: true,
              error: _creating ? null : auth.lastError,
              validator: (v) {
                if (v == null || v.isEmpty) return 'Required';
                if (_creating && v.length < 8) {
                  return 'Use at least 8 characters';
                }
                return null;
              },
            ),
            if (_creating) ...[
              const SizedBox(height: 16),
              AppTextField(
                controller: _confirm,
                label: 'Confirm password',
                obscureText: true,
                error: auth.lastError,
                validator: (v) =>
                    v != _password.text ? 'The passwords do not match' : null,
              ),
            ] else
              Align(
                alignment: Alignment.centerRight,
                child: TextButton(
                  onPressed: isBusy ? null : _forgotPassword,
                  child: const Text('Forgot password?'),
                ),
              ),
            const SizedBox(height: 8),
            ElevatedButton(
              onPressed: isBusy ? null : _submit,
              child: isBusy
                  ? const SizedBox(
                      width: 20,
                      height: 20,
                      child: CircularProgressIndicator(
                        strokeWidth: 2,
                        color: AppColors.primary,
                      ),
                    )
                  : Text(_creating ? 'Create account' : 'Sign in'),
            ),
            GoogleSignInButton(
              onPressed: isBusy
                  ? null
                  : () => _run(
                        (auth) => auth.signInWithGoogle(door: LoginDoor.student),
                      ),
            ),
            const SizedBox(height: 8),
            TextButton(
              onPressed: isBusy
                  ? null
                  : () {
                      context.read<AuthProvider>().clearError();
                      setState(() => _creating = !_creating);
                    },
              child: Text(
                _creating
                    ? 'I already have an account'
                    : 'Create an account with email',
              ),
            ),
            TextButton(
              onPressed: isBusy ? null : () => context.push(AppRoutes.feeLookup),
              child: const Text(
                'Parent, guardian or no account? Use payment code',
                textAlign: TextAlign.center,
              ),
            ),
            // May be the only page: popping gives a black screen.
            TextButton(
              onPressed: isBusy
                  ? null
                  : () => context.canPop()
                      ? context.pop()
                      : context.go(AppRoutes.roleSelect),
              child: const Text('← Back to role selection'),
            ),
          ],
        ),
      ),
    );
  }
}
