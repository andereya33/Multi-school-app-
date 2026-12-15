import '../../core/errors/app_failure.dart';
import '../../core/school/school_context.dart';
import '../../core/school/school_db.dart';
import '../models/school_info.dart';

/// The list of schools in the platform database.
class SchoolDirectory {
  /// One school's public record, or null if there is no such school.
  Future<SchoolInfo?> fetch(String schoolId) async {
    if (!SchoolContext.isSchoolId(schoolId)) return null;
    try {
      final doc = await SchoolDb.platform.collection('schools').doc(schoolId).get();
      return SchoolInfo.fromMap(doc.id, doc.data());
    } catch (e) {
      throw UnknownFailure('Could not reach the school list. Try again.');
    }
  }

  /// Chooses the school this build is for (`--dart-define=SCHOOL_ID=...`).
  /// Does nothing when the build names none: the legacy default is used.
  /// Throws if the school is unknown or suspended, so the app never falls back
  /// to another school's database.
  Future<void> useBuildSchool() async {
    const id = SchoolContext.buildSchoolId;
    if (id.isEmpty) return;
    final school = await fetch(id);
    if (school == null || !school.isUsable) {
      throw UnknownFailure('This school is not available.');
    }
    SchoolContext.select(schoolId: school.id, database: school.database);
  }
}
