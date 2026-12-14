import 'package:material_ui/material_ui.dart';
import 'package:go_router/go_router.dart';
import '../../core/router/app_routes.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_typography.dart';
import '../../widgets/common/accreditation_mark.dart';

/// Entry screen: tap to continue, no timer; fixed brand theme.
class WelcomeScreen extends StatelessWidget {
  const WelcomeScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.primary,
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 32),
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              // Uncropped logo.
              Flexible(
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 260, maxHeight: 240),
                  child: Image.asset(
                    'assets/icons/app_icon.png',
                    fit: BoxFit.contain,
                    semanticLabel: 'Rakai Community School of Nursing logo',
                  ),
                ),
              ),
              const SizedBox(height: 24),
              Text(
                'Welcome to School App',
                textAlign: TextAlign.center,
                style: AppTypography.heading2(context).copyWith(color: Colors.white),
              ),
              const SizedBox(height: 8),
              Text(
                'WE SERVE FOR BETTER HEALTH',
                style: AppTypography.tagline.copyWith(color: AppColors.accent),
              ),
              const AccreditationMark(),
              const SizedBox(height: 48),
              SizedBox(
                width: double.infinity,
                child: ElevatedButton(
                  style: ElevatedButton.styleFrom(
                    backgroundColor: Colors.white,
                    foregroundColor: AppColors.primary,
                    padding: const EdgeInsets.symmetric(vertical: 16),
                  ),
                  // push, so back returns here.
                  onPressed: () => context.push(AppRoutes.roleSelect),
                  child: Text(
                    'Continue',
                    style: AppTypography.button(context).copyWith(
                      fontSize: 16,
                      color: AppColors.primary,
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
