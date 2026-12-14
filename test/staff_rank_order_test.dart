import 'package:flutter_test/flutter_test.dart';
import 'package:rcsn_mobile_app/core/constants/user_role.dart';
import 'package:rcsn_mobile_app/data/models/staff_account.dart';

StaffAccount _staff(String id, UserRole role, {bool leading = false}) =>
    StaffAccount(
      id: id,
      name: id,
      email: '$id@school.test',
      role: role,
      status: StaffStatus.active,
      leading: leading,
    );

void main() {
  test('Directors come first, then the Principal, then the rest by rank', () {
    final sorted = sortedByRank([
      _staff('cook', UserRole.staffMember),
      _staff('bursar', UserRole.bursar),
      _staff('director', UserRole.director),
      _staff('principal', UserRole.principal),
      _staff('guard', UserRole.staffMember),
      _staff('leader', UserRole.director, leading: true),
      _staff('registrar', UserRole.registrar),
      _staff('deputy', UserRole.deputyPrincipal),
    ]);

    expect([
      for (final s in sorted) s.id
    ], [
      'leader',
      'director',
      'principal',
      'deputy',
      'registrar',
      'bursar',
      'cook',
      'guard',
    ]);
  });
}
