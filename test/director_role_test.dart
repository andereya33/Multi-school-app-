import 'package:flutter_test/flutter_test.dart';
import 'package:rcsn_mobile_app/core/constants/user_role.dart';
import 'package:rcsn_mobile_app/core/router/app_routes.dart';
import 'package:rcsn_mobile_app/core/router/route_access.dart';
import 'package:rcsn_mobile_app/data/models/staff_account.dart';

StaffAccount _director({bool leading = false}) => StaffAccount(
      id: 'd1',
      name: 'Mary Owner',
      email: 'mary@school.test',
      role: UserRole.director,
      status: StaffStatus.active,
      leading: leading,
    );

void main() {
  test('a Director is a staff role stored in the staff collection', () {
    expect(UserRole.director.isStaff, isTrue);
    expect(UserRole.director.collectionName, 'staff');
    expect(UserRole.director.label, 'Director');
  });

  test('a Director is not Principal level and cannot moderate or read the log',
      () {
    expect(UserRole.director.isPrincipalLevel, isFalse);
    expect(UserRole.director.canModeratePublic, isFalse);
    expect(UserRole.director.canReadPublicLog, isFalse);
  });

  test('a Director lands on the Director home', () {
    expect(staffHomeFor(UserRole.director), AppRoutes.directorHome);
  });

  test('the Leading Director is labelled as such; other Directors are not',
      () {
    expect(_director(leading: true).positionLabel, 'Leading Director');
    expect(_director(leading: true).isLeadingDirector, isTrue);
    expect(_director().positionLabel, 'Director');
    expect(_director().isLeadingDirector, isFalse);
  });
}
