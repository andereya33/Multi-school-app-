import 'dart:async';

import 'package:firebase_auth/firebase_auth.dart' show User;
import 'package:flutter_test/flutter_test.dart';
import 'package:rcsn_mobile_app/core/constants/user_role.dart';
import 'package:rcsn_mobile_app/core/errors/app_failure.dart';
import 'package:rcsn_mobile_app/data/models/staff_account.dart';
import 'package:rcsn_mobile_app/data/models/staff_application.dart';
import 'package:rcsn_mobile_app/data/models/tutor_account.dart';
import 'package:rcsn_mobile_app/data/repositories/staff_application_repository.dart';
import 'package:rcsn_mobile_app/data/repositories/staff_repository.dart';
import 'package:rcsn_mobile_app/data/repositories/tutor_repository.dart';
import 'package:rcsn_mobile_app/data/services/account_lock.dart';
import 'package:rcsn_mobile_app/data/services/auth_service.dart';
import 'package:rcsn_mobile_app/providers/auth_provider.dart';

// Fakes that behave like Firebase for the one thing under test: signing in
// emits an auth-state event, and signing out emits null.

class _FakeLock implements AccountLock {
  /// Set to make the next sign-in be refused.
  AppFailure? refusal;
  final recorded = <String>[];

  @override
  Future<void> check(String kind) async {}

  @override
  Future<void> record(String kind, {bool mustSucceed = false}) async {
    if (refusal != null) throw refusal!;
    recorded.add(kind);
  }
}

class _FakeUser implements User {
  _FakeUser(this.uid);
  @override
  final String uid;
  @override
  String? get email => '$uid@school.test';
  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _FakeAuthService implements AuthService {
  final _controller = StreamController<User?>.broadcast();
  User? _current;

  /// email -> uid (every password is accepted; passwords are not under test)
  final Map<String, String> accounts;
  _FakeAuthService(this.accounts);

  @override
  User? get currentUser => _current;

  @override
  Stream<User?> get authStateChanges => _controller.stream;

  @override
  Future<User> signInWithEmail({
    required String email,
    required String password,
  }) async {
    final uid = accounts[email];
    if (uid == null) throw const InvalidCredentialsFailure();
    final user = _FakeUser(uid);
    _current = user;
    _controller.add(user);
    return user;
  }

  final resetEmails = <String>[];

  @override
  Future<void> sendPasswordReset(String email) async => resetEmails.add(email);

  /// uid the Google picker returns; null = picker closed without a choice.
  String? googleUid;

  @override
  Future<User?> signInWithGoogle() async {
    final uid = googleUid;
    if (uid == null) return null;
    final user = _FakeUser(uid);
    _current = user;
    _controller.add(user);
    return user;
  }

  @override
  Future<void> signOut() async {
    _current = null;
    _controller.add(null);
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _FakeStaffRepository implements StaffRepository {
  final Map<String, StaffAccount> byUid;
  _FakeStaffRepository(this.byUid);

  @override
  Future<StaffAccount?> getStaffById(String uid, {bool cacheFirst = false}) async =>
      byUid[uid];

  /// The live record never changes in these tests.
  @override
  Stream<StaffAccount?> watchStaffById(String uid) =>
      const Stream<StaffAccount?>.empty();

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _FakeTutorRepository implements TutorRepository {
  final Map<String, TutorAccount> byUid;
  _FakeTutorRepository(this.byUid);

  /// Live record updates the test can push (approval, removal).
  final updates = StreamController<TutorAccount?>.broadcast();

  @override
  Future<TutorAccount?> getTutorById(String tutorId, {bool cacheFirst = false}) async =>
      byUid[tutorId];

  @override
  Stream<TutorAccount?> watchTutorById(String tutorId) => updates.stream;

  @override
  Future<TutorAccount> createPendingTutor({
    required String uid,
    required String name,
    required String email,
    required String phone,
  }) async {
    final account = TutorAccount(
      id: uid,
      name: name,
      email: email,
      phone: phone,
      status: AccountStatus.pending,
      registeredAt: DateTime(2026),
    );
    byUid[uid] = account;
    return account;
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

/// Nobody has applied: an account with no staff or tutor record ends up with
/// no application either. Without this the real repository would reach for
/// Firebase, which does not exist in a unit test.
class _FakeApplicationRepository implements StaffApplicationRepository {
  /// Applications written during a test, by uid.
  final created = <String, StaffApplication>{};

  @override
  Future<void> create(String uid, Map<String, dynamic> record) async {
    created[uid] = StaffApplication(
      id: uid,
      name: record['name'] as String,
      email: record['email'] as String,
      phone: record['phone'] as String,
      position: record['position'] as String,
    );
  }

  @override
  Future<StaffApplication?> getById(String uid) async => created[uid];

  @override
  Stream<StaffApplication?> watchById(String uid) =>
      Stream.value(created[uid]);

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

StaffAccount _staff(String id, UserRole role) => StaffAccount(
      id: id,
      name: 'Test $id',
      email: '$id@school.test',
      role: role,
      status: StaffStatus.active,
    );

final _tutor = TutorAccount(
  id: 'tutor1',
  name: 'Test Tutor',
  email: 'tutor1@school.test',
  status: AccountStatus.active,
  registeredAt: DateTime(2026),
);

AuthProvider _provider() => AuthProvider(
      accountLock: _FakeLock(),
      authService: _FakeAuthService({
        'bursar@school.test': 'bursar1',
        'registrar@school.test': 'registrar1',
        'tutor@school.test': 'tutor1',
      }),
      staffRepository: _FakeStaffRepository({
        'bursar1': _staff('bursar1', UserRole.bursar),
        'registrar1': _staff('registrar1', UserRole.registrar),
      }),
      tutorRepository: _FakeTutorRepository({'tutor1': _tutor}),
      applicationRepository: _FakeApplicationRepository(),
    );

AuthProvider _googleProvider(
  String? googleUid, {
  bool registrationOpen = true,
  _FakeApplicationRepository? applications,
  _FakeTutorRepository? tutors,
  bool hasStudentLink = false,
  _FakeLock? lock,
}) {
  final service = _FakeAuthService({})..googleUid = googleUid;
  return AuthProvider(
    accountLock: lock ?? _FakeLock(),
    authService: service,
    staffRepository: _FakeStaffRepository({
      'bursar1': _staff('bursar1', UserRole.bursar),
    }),
    tutorRepository: tutors ?? _FakeTutorRepository({'tutor1': _tutor}),
    applicationRepository: applications ?? _FakeApplicationRepository(),
    registrationOpen: () async => registrationOpen,
    hasStudentLink: (_) async => hasStudentLink,
  );
}

Future<void> _settle() => pumpEventQueue(times: 50);

void main() {
  test('Bursar signing in at the staff login goes to the Bursar screen',
      () async {
    final auth = _provider();
    await auth.signIn(
      email: 'bursar@school.test',
      password: 'x',
      door: LoginDoor.staff,
    );
    await _settle();

    expect(auth.resolvedRole, UserRole.bursar);
    expect(auth.isUsableStaffSession, isTrue);
    expect(auth.lastError, isNull);
  });

  test('Registrar signing in at the staff login goes to the Registrar screen',
      () async {
    final auth = _provider();
    await auth.signIn(
      email: 'registrar@school.test',
      password: 'x',
      door: LoginDoor.staff,
    );
    await _settle();

    expect(auth.resolvedRole, UserRole.registrar);
    expect(auth.isUsableStaffSession, isTrue);
  });

  test('Tutor signing in at the staff login is accepted', () async {
    final auth = _provider();
    await auth.signIn(
      email: 'tutor@school.test',
      password: 'x',
      door: LoginDoor.staff,
    );
    await _settle();

    expect(auth.resolvedRole, UserRole.tutor);
    expect(auth.isUsableTutorSession, isTrue);
    expect(auth.lastError, isNull);
  });

  test('No sign-in ever names a role in an error', () async {
    // Staff at the wrong door used to hear "This account is Bursar". There is
    // one entry now, so a role is never named.
    final auth = _provider();
    await auth.signIn(
      email: 'bursar@school.test',
      password: 'x',
      door: LoginDoor.staff,
    );
    await _settle();

    expect(auth.resolvedRole, UserRole.bursar);
    expect(auth.lastError, isNull);
  });

  test('A failed sign-in does not leave its door behind for the next one',
      () async {
    final auth = _provider();
    await expectLater(
      auth.signIn(
        email: 'nobody@school.test',
        password: 'x',
        door: LoginDoor.staff,
      ),
      throwsA(isA<InvalidCredentialsFailure>()),
    );

    // A sign-in with no door (like a restored session or a new tutor
    // registration) must not be judged by the failed attempt before it.
    await auth.signIn(email: 'tutor@school.test', password: 'x');
    await _settle();

    expect(auth.resolvedRole, UserRole.tutor);
    expect(auth.isUsableTutorSession, isTrue);
  });

  group('Google sign-in', () {
    test('a Google account with a staff record is accepted', () async {
      final auth = _googleProvider('bursar1');
      await auth.signInWithGoogle(door: LoginDoor.staff);
      await _settle();

      expect(auth.resolvedRole, UserRole.bursar);
      expect(auth.isUsableStaffSession, isTrue);
    });

    test('a Google account with no record continues into Create account',
        () async {
      final auth = _googleProvider('stranger');
      await auth.signInWithGoogle(door: LoginDoor.staff);
      await _settle();

      // Not signed out and not told "No account found".
      expect(auth.isSignedIn, isTrue);
      expect(auth.needsRegistration, isTrue);
      expect(auth.resolvedRole, isNull);
      expect(auth.lastError, isNull);
    });

    test('with registration closed it is signed out with an error', () async {
      final auth = _googleProvider('stranger', registrationOpen: false);
      await auth.signInWithGoogle(door: LoginDoor.staff);
      await _settle();

      expect(auth.needsRegistration, isFalse);
      expect(auth.isSignedIn, isFalse);
      expect(auth.lastError?.message, contains('No account found'));
    });

    test('the Student door keeps an account with no record as a student',
        () async {
      final auth = _googleProvider('pupil');
      await auth.signInWithGoogle(door: LoginDoor.student);
      await _settle();

      // Never sent into staff registration, never told "No account found".
      expect(auth.isSignedIn, isTrue);
      expect(auth.isStudentAccount, isTrue);
      expect(auth.needsRegistration, isFalse);
      expect(auth.resolvedRole, isNull);
      expect(auth.lastError, isNull);
    });

    test('a linked student account stays a student at the staff door',
        () async {
      final auth = _googleProvider('pupil', hasStudentLink: true);
      await auth.signInWithGoogle(door: LoginDoor.staff);
      await _settle();

      expect(auth.isStudentAccount, isTrue);
      expect(auth.needsRegistration, isFalse);
      expect(auth.isSignedIn, isTrue);
    });

    test('a staff account at the Student door is still staff', () async {
      final auth = _googleProvider('bursar1');
      await auth.signInWithGoogle(door: LoginDoor.student);
      await _settle();

      expect(auth.isUsableStaffSession, isTrue);
      expect(auth.isStudentAccount, isFalse);
    });

    test('finishing Create account makes a waiting application', () async {
      final applications = _FakeApplicationRepository();
      final auth = _googleProvider('stranger', applications: applications);
      await auth.signInWithGoogle(door: LoginDoor.staff);
      await _settle();

      await auth.completeGoogleRegistration(
        name: 'Sam Stranger',
        phone: '0700000000',
        position: 'Librarian',
        description: '',
        isOther: false,
        asTutor: false,
      );
      await _settle();

      expect(applications.created['stranger']?.position, 'Librarian');
      expect(applications.created['stranger']?.email, 'stranger@school.test');
      expect(auth.needsRegistration, isFalse);
      expect(auth.isApplicant, isTrue);
    });

    test('a Google tutor becomes a pending tutor on the waiting screen',
        () async {
      final tutors = _FakeTutorRepository({});
      final auth = _googleProvider('newtutor', tutors: tutors);
      await auth.signInWithGoogle(door: LoginDoor.staff);
      await _settle();

      await auth.completeGoogleRegistration(
        name: 'Tina Tutor',
        phone: '0700000000',
        position: 'Tutor',
        description: '',
        isOther: false,
        asTutor: true,
      );
      await _settle();

      expect(tutors.byUid['newtutor']?.isPending, isTrue);
      expect(auth.isPendingTutor, isTrue);
    });

    test('a senior title cannot be applied for this way either', () async {
      final auth = _googleProvider('stranger');
      await auth.signInWithGoogle(door: LoginDoor.staff);
      await _settle();

      await expectLater(
        auth.completeGoogleRegistration(
          name: 'Sam Stranger',
          phone: '0700000000',
          position: 'Bursar',
          description: '',
          isOther: true,
          asTutor: false,
        ),
        throwsA(isA<AppFailure>()),
      );
      expect(auth.needsRegistration, isTrue);
    });

    test('an email sign-in with no record is still signed out', () async {
      final auth = AuthProvider(
        accountLock: _FakeLock(),
        authService: _FakeAuthService({'ghost@school.test': 'ghost1'}),
        staffRepository: _FakeStaffRepository({}),
        tutorRepository: _FakeTutorRepository({}),
        applicationRepository: _FakeApplicationRepository(),
        registrationOpen: () async => true,
        hasStudentLink: (_) async => false,
      );
      await auth.signIn(
        email: 'ghost@school.test',
        password: 'x',
        door: LoginDoor.staff,
      );
      await _settle();

      expect(auth.needsRegistration, isFalse);
      expect(auth.isSignedIn, isFalse);
      expect(auth.lastError?.message, contains('No account found'));
    });

    test('a tutor Google account is accepted at the staff door', () async {
      final auth = _googleProvider('tutor1');
      await auth.signInWithGoogle(door: LoginDoor.staff);
      await _settle();

      expect(auth.resolvedRole, UserRole.tutor);
      expect(auth.lastError, isNull);
    });

    test('closing the Google picker is not an error', () async {
      final auth = _googleProvider(null);
      await auth.signInWithGoogle(door: LoginDoor.staff);
      await _settle();

      expect(auth.isSignedIn, isFalse);
      expect(auth.lastError, isNull);
    });
  });

  group('tutor approval', () {
    final pending = TutorAccount(
      id: 'tutor1',
      name: 'Test Tutor',
      email: 'tutor1@school.test',
      status: AccountStatus.pending,
      registeredAt: DateTime(2026),
    );

    (AuthProvider, _FakeTutorRepository) pendingProvider() {
      final tutors = _FakeTutorRepository({'tutor1': pending});
      final auth = AuthProvider(
        accountLock: _FakeLock(),
        authService: _FakeAuthService({'tutor@school.test': 'tutor1'}),
        staffRepository: _FakeStaffRepository({}),
        tutorRepository: tutors,
        applicationRepository: _FakeApplicationRepository(),
      );
      return (auth, tutors);
    }

    test('a pending tutor signs in but has no usable session', () async {
      final (auth, _) = pendingProvider();
      await auth.signIn(email: 'tutor@school.test', password: 'x');
      await _settle();

      expect(auth.resolvedRole, UserRole.tutor);
      expect(auth.tutorAccount?.isPending, isTrue);
      expect(auth.isUsableTutorSession, isFalse);
    });

    test('a pending tutor is held on the waiting screen, not an applicant',
        () async {
      final (auth, tutors) = pendingProvider();
      await auth.signIn(email: 'tutor@school.test', password: 'x');
      await _settle();

      // The router sends both to the same waiting screen.
      expect(auth.isPendingTutor, isTrue);
      expect(auth.isApplicant, isFalse);

      tutors.updates.add(TutorAccount(
        id: 'tutor1',
        name: 'Test Tutor',
        email: 'tutor1@school.test',
        status: AccountStatus.active,
        registeredAt: DateTime(2026),
      ));
      await _settle();

      // Approved: the waiting screen is left and the dashboard opens.
      expect(auth.isPendingTutor, isFalse);
      expect(auth.isUsableTutorSession, isTrue);
    });

    test('an active, suspended or staff session is never a pending tutor',
        () async {
      final auth = _provider();
      await auth.signIn(email: 'tutor@school.test', password: 'x');
      await _settle();
      expect(auth.isPendingTutor, isFalse);

      final staff = _provider();
      await staff.signIn(email: 'bursar@school.test', password: 'x');
      await _settle();
      expect(staff.isPendingTutor, isFalse);
    });

    test('approval lets a waiting tutor in without signing in again',
        () async {
      final (auth, tutors) = pendingProvider();
      await auth.signIn(email: 'tutor@school.test', password: 'x');
      await _settle();

      tutors.updates.add(TutorAccount(
        id: 'tutor1',
        name: 'Test Tutor',
        email: 'tutor1@school.test',
        status: AccountStatus.active,
        registeredAt: DateTime(2026),
      ));
      await _settle();

      expect(auth.isUsableTutorSession, isTrue);
    });

    test('a rejected registration ends the session with a message', () async {
      final (auth, tutors) = pendingProvider();
      await auth.signIn(email: 'tutor@school.test', password: 'x');
      await _settle();

      tutors.updates.add(null);
      await _settle();

      expect(auth.isSignedIn, isFalse);
      expect(auth.lastError?.message, contains('not approved'));
      expect(auth.lastError?.message, isNot(contains('Registrar')));
    });
  });

  test('a password reset goes to the typed email, trimmed', () async {
    final service = _FakeAuthService({});
    final auth = AuthProvider(
        accountLock: _FakeLock(),
      authService: service,
      staffRepository: _FakeStaffRepository({}),
      tutorRepository: _FakeTutorRepository({}),
      applicationRepository: _FakeApplicationRepository(),
    );

    await auth.sendPasswordReset('  tutor@school.test ');

    expect(service.resetEmails, ['tutor@school.test']);
  });

  test('a fresh sign-in records the account type, and a refusal signs out',
      () async {
    final lock = _FakeLock();
    final auth = _googleProvider('bursar1', lock: lock);
    await auth.signInWithGoogle(door: LoginDoor.staff);
    await _settle();
    expect(lock.recorded, ['staff']);

    lock.refusal = const UnknownFailure('This device is registered for a student.');
    final blocked = _googleProvider('bursar1', lock: lock);
    await blocked.signInWithGoogle(door: LoginDoor.staff);
    await _settle();
    expect(blocked.isSignedIn, isFalse);
    expect(blocked.resolvedRole, isNull);
    expect(blocked.lastError?.message, contains('registered for a student'));
  });
}
