import 'dart:async';

import 'package:firebase_auth/firebase_auth.dart' hide AuthProvider;
import 'package:flutter/foundation.dart';

import '../core/errors/app_failure.dart';
import '../core/utils/student_number.dart';
import '../data/models/student_claim_request.dart';
import '../data/models/student_record.dart';
import '../data/repositories/student_link_repository.dart';
import '../data/repositories/student_repository.dart';
import '../data/services/auth_service.dart';
import '../data/services/student_account_api.dart';
import 'auth_provider.dart';

/// Where a student is in the sign-in steps. The account decides it, never a
/// saved student number.
enum StudentStage {
  /// Not signed in as a student.
  signedOut,

  /// Asking the server where this account stands.
  checking,

  /// Email sign-in whose address is not verified yet.
  verifyEmail,

  /// Signed in, no student number linked: "Welcome to School App".
  welcome,

  /// The form: student number, full names, date of birth.
  claim,

  /// The matched record, to accept or cancel.
  confirm,

  /// The details did not match and the Registrar was asked to check them.
  awaitingRegistrar,

  /// Linked, no PIN yet.
  setPin,

  /// Linked with a PIN, and the PIN has not been entered for this session.
  enterPin,

  /// Forgotten PIN: the five details.
  resetPin,

  /// Linked, PIN checked: the dashboard.
  active,

  /// The server could not be reached or the record is missing; Retry.
  error,
}

/// A student's account: Google or email sign-in, tied to a student number and
/// protected by a PIN that only the Worker checks. The PIN is never kept here.
///
/// After a correct PIN the Worker sets a `pinUntil` claim on the account; the
/// rules and this class read it, so a restored session asks for the PIN again
/// once it has run out (and after every sign-out).
class StudentProvider extends ChangeNotifier {
  final StudentAccountApi _api;
  final StudentLinkRepository _links;
  final StudentRepository _students;
  final Future<int?> Function() _pinUntil;
  final Future<void> Function() _refreshToken;
  final Future<bool> Function() _refreshEmailVerified;
  final Future<void> Function() _sendVerification;
  final DateTime Function() _now;

  AuthProvider? _auth;

  StudentProvider({
    StudentAccountApi? api,
    StudentLinkRepository? links,
    StudentRepository? repository,
    Future<int?> Function()? pinUntil,
    Future<void> Function()? refreshToken,
    Future<bool> Function()? refreshEmailVerified,
    Future<void> Function()? sendVerification,
    DateTime Function()? now,
  })  : _api = api ?? StudentAccountApi(),
        _links = links ?? StudentLinkRepository(),
        _students = repository ?? StudentRepository(),
        _pinUntil = pinUntil ?? _claimPinUntil,
        _refreshToken = refreshToken ?? _forceNewToken,
        _refreshEmailVerified =
            refreshEmailVerified ?? (() => AuthService().refreshEmailVerified()),
        _sendVerification =
            sendVerification ?? (() => AuthService().sendEmailVerification()),
        _now = now ?? DateTime.now;

  static Future<int?> _claimPinUntil() async {
    final result = await FirebaseAuth.instance.currentUser?.getIdTokenResult();
    final value = result?.claims?['pinUntil'];
    return value is num ? value.toInt() : null;
  }

  static Future<void> _forceNewToken() async {
    await FirebaseAuth.instance.currentUser?.getIdToken(true);
  }

  StudentStage _stage = StudentStage.signedOut;
  String? _uid;
  bool _emailVerified = true;
  bool _isRestoring = true;
  bool _busy = false;
  bool _locked = false;
  int _run = 0;
  AppFailure? _lastError;
  Timer? _expiry;
  ClaimPreview? _preview;
  StudentRecord? _currentStudent;

  StudentStage get stage => _stage;
  AppFailure? get lastError => _lastError;

  /// The details to confirm, while [stage] is [StudentStage.confirm].
  ClaimPreview? get preview => _preview;

  /// A request is running; disable the buttons.
  bool get isBusy => _busy;

  /// Five wrong PINs in a row lock the account for 15 minutes.
  bool get isLocked => _locked;

  /// Waiting for the Registrar; [stage] stays [StudentStage.welcome].
  bool get isAwaitingVerification => _pending;
  String? get rejectionReason => _rejectionReason;
  bool _pending = false;
  String? _rejectionReason;

  /// True until the first answer about who is signed in; show loading.
  bool get isRestoring => _isRestoring;

  /// Signed in as a student and not yet through every step.
  bool get isStudentAccount => _stage != StudentStage.signedOut;

  StudentRecord? get currentStudent => _currentStudent;
  bool get hasActiveSession => _currentStudent != null;

  /// Linked, PIN checked, and enrolled. Check this, not just [hasActiveSession].
  bool get isUsableSession =>
      _stage == StudentStage.active &&
      _currentStudent != null &&
      _currentStudent!.isEnrolled;

  /// Follows the sign-in. Call once; the listener is removed on dispose.
  void bindTo(AuthProvider auth) {
    _auth?.removeListener(_onAuthChanged);
    _auth = auth;
    auth.addListener(_onAuthChanged);
    _onAuthChanged();
  }

  void _onAuthChanged() {
    final auth = _auth;
    if (auth == null) return;
    syncAccount(
      uid: auth.firebaseUser?.uid,
      isStudentAccount: auth.isStudentAccount,
      emailVerified: auth.firebaseUser?.emailVerified ?? true,
      resolving: auth.isResolving,
    );
  }

  /// Called with the sign-in's state. Does nothing while the account is still
  /// being resolved, or when nothing changed.
  @visibleForTesting
  void syncAccount({
    required String? uid,
    required bool isStudentAccount,
    bool emailVerified = true,
    bool resolving = false,
  }) {
    if (resolving) return;
    if (!isStudentAccount || uid == null) {
      if (_uid != null || _stage != StudentStage.signedOut || _isRestoring) {
        _reset();
      }
      return;
    }
    // A verified address never goes back to unverified: the sign-in's own
    // copy can lag behind a check made here.
    final verified = emailVerified || (uid == _uid && _emailVerified);
    if (uid == _uid && verified == _emailVerified) return;
    _uid = uid;
    _emailVerified = verified;
    _resolve();
  }

  /// Goes back to the PIN screen when the PIN session runs out while the app
  /// is open.
  Future<void> _watchExpiry(int run) async {
    int? until;
    try {
      until = await _pinUntil();
    } catch (_) {
      return;
    }
    if (run != _run || until == null) return;
    _expiry?.cancel();
    final left = until - _nowSeconds;
    _expiry = Timer(Duration(seconds: left > 0 ? left : 0), () {
      if (_stage != StudentStage.active) return;
      _currentStudent = null;
      _show(StudentStage.enterPin);
    });
  }

  void _reset() {
    _expiry?.cancel();
    _run++;
    _uid = null;
    _emailVerified = true;
    _stage = StudentStage.signedOut;
    _currentStudent = null;
    _preview = null;
    _lastError = null;
    _locked = false;
    _pending = false;
    _rejectionReason = null;
    _busy = false;
    _isRestoring = false;
    notifyListeners();
  }

  void _show(StudentStage stage, {AppFailure? error}) {
    _stage = stage;
    _lastError = error;
    _isRestoring = false;
    notifyListeners();
  }

  int get _nowSeconds => _now().millisecondsSinceEpoch ~/ 1000;

  Future<bool> _pinStillGood() async {
    try {
      return (await _pinUntil() ?? 0) > _nowSeconds;
    } catch (_) {
      return false;
    }
  }

  /// Where does this account stand? Asks the server, then picks the step.
  Future<void> _resolve() async {
    final run = ++_run;
    _preview = null;
    _currentStudent = null;
    _show(StudentStage.checking);
    if (!_emailVerified) {
      _show(StudentStage.verifyEmail);
      return;
    }
    try {
      final status = await _api.status();
      if (run != _run) return;
      _locked = status.locked;
      _pending = status.pending;
      _rejectionReason = status.rejectionReason;
      if (!status.linked) {
        final request = await _requestState();
        if (run != _run) return;
        if (request.isPending) {
          _show(StudentStage.awaitingRegistrar);
        } else if (request.isRejected) {
          _show(
            StudentStage.claim,
            error: UnknownFailure(
              'The Registrar could not verify your details'
              '${request.reason.isEmpty ? '' : ': ${request.reason}'}. '
              'Check them and try again, or visit the Registrar.',
            ),
          );
        } else {
          _show(StudentStage.welcome);
        }
      } else if (!status.pinSet) {
        _show(StudentStage.setPin);
      } else if (await _pinStillGood()) {
        await _enter(run);
      } else {
        _show(StudentStage.enterPin);
      }
    } on StudentAccountFailure catch (e) {
      if (run != _run) return;
      // No connection: a PIN session still in force and a link saved on the
      // phone are enough to open what is saved here.
      if (e.isOffline && await _pinStillGood()) {
        await _enter(run, cacheFirst: true);
        return;
      }
      _show(StudentStage.error, error: e);
    } catch (e) {
      if (run != _run) return;
      _show(StudentStage.error, error: _failure(e));
    }
  }

  /// A failed lookup must not block the student: they just see Welcome.
  Future<ClaimRequestState> _requestState() async {
    try {
      return await _api.requestState();
    } catch (_) {
      return const ClaimRequestState('none');
    }
  }

  AppFailure _failure(Object e) => e is AppFailure
      ? e
      : const UnknownFailure('Something went wrong. Try again.');

  /// PIN is good: read the link and the student record, then open the app.
  Future<void> _enter(int run, {bool cacheFirst = false}) async {
    final uid = _uid;
    if (uid == null) return;
    try {
      final link = await _links.getOwn(uid, cacheFirst: cacheFirst);
      if (run != _run) return;
      if (link == null) {
        // The Registrar unlinked this account: back to the start.
        _show(StudentStage.welcome);
        return;
      }
      final record = await _students.findByStudentNumber(link.studentNumber);
      if (run != _run) return;
      if (record == null) {
        _show(
          StudentStage.error,
          error: const UnknownFailure(
            'Your student record could not be found. Contact the Registrar.',
          ),
        );
        return;
      }
      _currentStudent = record;
      _show(StudentStage.active);
      await _watchExpiry(run);
    } catch (e) {
      if (run != _run) return;
      _show(StudentStage.error, error: _failure(e));
    }
  }

  // ---------------------------------------------------------------- Actions

  void retry() {
    if (_uid != null) _resolve();
  }

  /// Welcome to the form.
  void startClaim() {
    if (_stage != StudentStage.welcome) return;
    _show(StudentStage.claim);
  }

  /// Back to Welcome from the form or the confirm screen. Nothing changes.
  void cancelClaim() {
    if (_stage != StudentStage.claim && _stage != StudentStage.confirm) return;
    _preview = null;
    _show(StudentStage.welcome);
  }

  /// Checks the three details together. A mismatch gives one generic message
  /// that never says which part was wrong.
  Future<void> submitClaim({
    required String studentNumber,
    required String fullNames,
    required String dateOfBirth,
  }) async {
    final formatError = StudentNumber.basicError(studentNumber);
    if (formatError != null) {
      _lastError = UnknownFailure(formatError);
      notifyListeners();
      return;
    }
    await _guarded(() async {
      final preview = await _api.claim(
        studentNumber: studentNumber.trim(),
        fullNames: fullNames.trim(),
        dateOfBirth: dateOfBirth,
      );
      _preview = preview;
      _show(StudentStage.confirm);
    });
  }

  /// The details did not match: asks the Registrar to check them. The student
  /// then waits; the Registrar decides.
  Future<void> askRegistrar({
    required String studentNumber,
    required String fullNames,
    required String dateOfBirth,
  }) async {
    await _guarded(() async {
      await _api.requestVerification(
        studentNumber: studentNumber.trim(),
        fullNames: fullNames.trim(),
        dateOfBirth: dateOfBirth,
      );
      _show(StudentStage.awaitingRegistrar);
    });
  }

  /// Accept: ties the number to this account, then the PIN is next.
  Future<void> acceptClaim() async {
    final preview = _preview;
    if (preview == null) return;
    await _guarded(() async {
      await _api.acceptClaim(preview.ticket);
      _preview = null;
      _pending = true;
      _rejectionReason = null;
      _show(StudentStage.welcome);
    });
  }

  /// The first PIN. Signs the student in for this session.
  Future<void> setPin(String pin) async {
    final run = _run;
    await _guarded(() async {
      await _api.setPin(pin);
      await _refreshToken();
      await _enter(run);
    });
  }

  /// A later sign-in: Google or email, then the PIN.
  Future<void> submitPin(String pin) async {
    final run = _run;
    await _guarded(() async {
      try {
        await _api.verifyPin(pin);
      } on StudentAccountFailure catch (e) {
        if (e.status == 429) _locked = true;
        rethrow;
      }
      _locked = false;
      await _refreshToken();
      await _enter(run);
    });
  }

  void startPinReset() {
    if (_stage != StudentStage.enterPin) return;
    _show(StudentStage.resetPin);
  }

  void cancelPinReset() {
    if (_stage != StudentStage.resetPin) return;
    _show(StudentStage.enterPin);
  }

  /// All five details must match; then a new PIN is set.
  Future<void> resetPin({
    required String studentNumber,
    required String fullNames,
    required String dateOfBirth,
    required int setNumber,
    required String guardian,
  }) =>
      _guarded(() async {
        await _api.resetPin(
          studentNumber: studentNumber.trim(),
          fullNames: fullNames.trim(),
          dateOfBirth: dateOfBirth,
          setNumber: setNumber,
          guardian: guardian.trim(),
        );
        await _refreshToken();
        _locked = false;
        _show(StudentStage.setPin);
      });

  /// Settings: a new PIN. The caller has just signed in again (see
  /// [AuthService.reauthenticate]); the server refuses otherwise. Returns
  /// whether it worked, with the reason in [lastError] if not.
  Future<bool> changePin(String newPin) async {
    var ok = false;
    await _guarded(() async {
      await _refreshToken();
      await _api.setPin(newPin);
      await _refreshToken();
      ok = true;
    });
    return ok;
  }

  /// The email link was used: carry on.
  Future<bool> checkEmailVerified() async {
    var ok = false;
    await _guarded(() async {
      ok = await _refreshEmailVerified();
      if (ok) {
        _emailVerified = true;
        await _resolve();
      }
    });
    return ok;
  }

  Future<void> resendVerification() =>
      _guarded(_sendVerification);

  void clearError() {
    if (_lastError == null) return;
    _lastError = null;
    notifyListeners();
  }

  /// Ends the PIN session on the server so the next sign-in asks for the PIN.
  /// Best effort: offline, the claim runs out by itself within 12 hours.
  Future<void> endPinSession() async {
    try {
      await _api.endSession();
    } catch (_) {}
  }

  /// Sign out of the student account on this phone (Settings, borrowed phones).
  Future<void> clearSession() async {
    await endPinSession();
    await _auth?.signOut();
  }

  Future<void> _guarded(Future<void> Function() action) async {
    if (_busy) return;
    _busy = true;
    _lastError = null;
    notifyListeners();
    try {
      await action();
    } on AppFailure catch (e) {
      _lastError = e;
    } catch (_) {
      _lastError = const UnknownFailure('Something went wrong. Try again.');
    } finally {
      _busy = false;
      notifyListeners();
    }
  }

  @override
  void dispose() {
    _expiry?.cancel();
    _auth?.removeListener(_onAuthChanged);
    _api.close();
    super.dispose();
  }
}
