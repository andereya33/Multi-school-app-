import '../../core/school/school_context.dart';

/// A school as the platform database lists it: `schools/{id}`. Only public
/// fields are kept there; the school's registration numbers, director and
/// subscription are in a private record the app cannot read.
class SchoolInfo {
  const SchoolInfo({
    required this.id,
    required this.name,
    required this.database,
    required this.status,
  });

  /// Registered, waiting for its director to open the school profile.
  static const String awaitingDirector = 'awaiting_director';
  static const String active = 'active';
  static const String suspended = 'suspended';

  final String id;
  final String name;
  final String database;
  final String status;

  /// A suspended school, or one with a malformed record, cannot be used.
  bool get isUsable =>
      (status == awaitingDirector || status == active) &&
      SchoolContext.isSchoolId(id) &&
      SchoolContext.isSchoolDatabase(database);

  static SchoolInfo? fromMap(String id, Map<String, dynamic>? data) {
    if (data == null) return null;
    final name = data['name'];
    final database = data['database'];
    final status = data['status'];
    if (name is! String || database is! String || status is! String) {
      return null;
    }
    return SchoolInfo(id: id, name: name, database: database, status: status);
  }
}
