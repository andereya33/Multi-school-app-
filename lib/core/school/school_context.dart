/// The school the app is working with.
///
/// Every school has its own Firestore database; the app opens only the one of
/// the chosen school, and tells the Worker which school it means. Until a
/// school is chosen (the Choose school screen comes later) the legacy default
/// database is used, as before.
class SchoolContext {
  SchoolContext._();

  /// The school this build is for: `--dart-define=SCHOOL_ID=...`. Empty means
  /// the legacy default database.
  static const String buildSchoolId = String.fromEnvironment('SCHOOL_ID');

  /// The platform database, edited only by the app owner, lists the schools.
  static const String platformDatabase = 'platform';

  /// Sent to the Worker so it can open the same school's database. The Worker
  /// looks the school up itself; the app never sends a database name to it.
  static const String workerHeader = 'X-School-Id';

  static final RegExp _schoolId = RegExp(r'^[a-z0-9][a-z0-9-]{1,40}$');
  static final RegExp _database = RegExp(r'^[a-z][a-z0-9-]{2,61}[a-z0-9]$');

  static bool isSchoolId(String value) => _schoolId.hasMatch(value);

  /// Firestore database names: 4 to 63 lowercase letters, digits and hyphens.
  /// The platform database is never a school's.
  static bool isSchoolDatabase(String value) =>
      _database.hasMatch(value) && value != platformDatabase;

  static String? _currentId;
  static String? _currentDatabase;

  /// The chosen school, or null while the legacy default is in use.
  static String? get schoolId => _currentId;

  /// The chosen school's database, or null for the legacy default.
  static String? get database => _currentDatabase;

  static void select({required String schoolId, required String database}) {
    if (!isSchoolId(schoolId)) throw ArgumentError.value(schoolId, 'schoolId');
    if (!isSchoolDatabase(database)) {
      throw ArgumentError.value(database, 'database');
    }
    _currentId = schoolId;
    _currentDatabase = database;
  }

  static void clear() {
    _currentId = null;
    _currentDatabase = null;
  }

  /// [headers] plus the school header, when a school is chosen.
  static Map<String, String> withWorkerHeader(
      [Map<String, String> headers = const {}]) {
    final id = _currentId;
    return {...headers, if (id != null) workerHeader: id};
  }
}
