<?php
/**
	* SEO settings tab view.
	*
	* @package TPA
	*/

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

if ( ! current_user_can( 'manage_options' ) ) {
	return;
}

$official_seo_pack = class_exists( 'TPA_SEO_Compatibility' ) && TPA_SEO_Compatibility::is_official_seo_pack_active();
$seo_enabled       = class_exists( 'TPA_SEO_Compatibility' ) && TPA_SEO_Compatibility::is_seo_translations_enabled();
$visual_editor_url = home_url( '/?trp-edit-translation=true' );
$pro_upgrade_url   = 'https://coolplugins.net/product/automatic-translate-addon-for-translatepress-pro/?utm_source=tpa_plugin&utm_medium=inside&utm_campaign=get_pro&utm_content=seo_tab#pricing';
?>
<div class="tpa-dashboard-settings tpa-dashboard-seo autotp-seo-settings">
	<div class="tpa-dashboard-settings-container">
		<div class="autotp-seo-intro">
			<h2>
				<?php esc_html_e( 'SEO & URL slug translation', 'automatic-translate-addon-for-translatepress' ); ?>
			</h2>
			<p>
				<?php esc_html_e( 'Manage SEO content and multilingual URLs for your website.', 'automatic-translate-addon-for-translatepress' ); ?>
			</p>
		</div>
		<?php if ( $official_seo_pack ) : ?>
		<div class="notice notice-info inline">
			<p>
				<?php esc_html_e( 'TranslatePress SEO Pack is active and handles SEO content and URL slugs. AI translation remains available through this plugin.', 'automatic-translate-addon-for-translatepress' ); ?>
				<a href="<?php echo esc_url( admin_url( 'admin.php?page=trp_addons_page' ) ); ?>">
					<?php esc_html_e( 'Manage in TranslatePress → Add-ons', 'automatic-translate-addon-for-translatepress' ); ?>
				</a>
			</p>
		</div>
		<?php endif; ?>
		<form action="<?php echo esc_url( admin_url( 'options.php' ) ); ?>" method="post" class="tpa-dashboard-settings-form tpa-settings-form">
			<?php settings_fields( 'tpa-seo-settings' ); ?>
			<section class="autotp-seo-card" aria-labelledby="autotp-seo-meta-heading">
				<div class="autotp-seo-card-heading">
					<h2 id="autotp-seo-meta-heading">
						<img src="<?php echo esc_url( TPA_URL . 'assets/images/language-detection.svg' ); ?>" alt="" width="24" height="24" />
						<?php esc_html_e( 'SEO translation', 'automatic-translate-addon-for-translatepress' ); ?>
					</h2>
				</div>
				<p>
					<?php esc_html_e( 'Translate SEO titles, meta descriptions, Open Graph, Twitter Cards, image ALT text, and image titles.', 'automatic-translate-addon-for-translatepress' ); ?>
				</p>
				<div class="autotp-seo-option">
					<label class="tpa-setting-block-toggle-label" for="tpa_seo_translations_enabled">
						<input type="checkbox" id="tpa_seo_translations_enabled" name="tpa_seo_translations_enabled" value="1" <?php checked( $seo_enabled ); ?> />
						<span>
							<?php esc_html_e( 'Enable SEO translation', 'automatic-translate-addon-for-translatepress' ); ?>
						</span>
					</label>
					<p>
						<?php esc_html_e( 'Include SEO content when translating a single page in the visual editor.', 'automatic-translate-addon-for-translatepress' ); ?>
					</p>
					<a class="autotp-seo-editor-link" href="<?php echo esc_url( $visual_editor_url ); ?>" target="_blank" rel="noopener noreferrer">
						<?php esc_html_e( 'Open visual editor', 'automatic-translate-addon-for-translatepress' ); ?> ↗
					</a>
				</div>
			</section>
			<section class="autotp-seo-card" aria-labelledby="autotp-seo-slug-heading">
				<div class="autotp-seo-card-heading">
					<h2 id="autotp-seo-slug-heading">
						<img src="<?php echo esc_url( TPA_URL . 'assets/images/automatic-page-translation.svg' ); ?>" alt="" width="24" height="24" />
						<?php esc_html_e( 'URL slug translation', 'automatic-translate-addon-for-translatepress' ); ?>
					</h2>
				</div>
				<p>
					<?php esc_html_e( 'Translate URL slugs so visitors can browse your website in their language.', 'automatic-translate-addon-for-translatepress' ); ?>
				</p>
				<div class="autotp-seo-option">
					<div class="autotp-seo-option-heading">
						<label class="tpa-setting-block-toggle-label" for="tpa_slug_translation_enabled">
							<input type="checkbox" id="tpa_slug_translation_enabled" name="tpa_slug_translation_enabled" value="1" <?php checked( TPA_SEO_Compatibility::is_slug_translation_enabled() ); ?> />
							<span>
								<?php esc_html_e( 'Enable slug translation', 'automatic-translate-addon-for-translatepress' ); ?>
							</span>
						</label>
						<span class="autotp-seo-badge autotp-seo-badge-pro" title="<?php esc_attr_e( 'Available in AI Translation For TranslatePress (Pro)', 'automatic-translate-addon-for-translatepress' ); ?>">
							<?php esc_html_e( 'Automatic Translation in Pro', 'automatic-translate-addon-for-translatepress' ); ?>
						</span>
					</div>
					<p>
						<?php esc_html_e( 'Enable manual translation for post, page, taxonomy, and other URL slugs in the String Translation editor.', 'automatic-translate-addon-for-translatepress' ); ?>
					</p>
					<div class="autotp-seo-slug-actions">
						<a class="autotp-seo-editor-link" href="<?php echo esc_url( home_url( '/?trp-string-translation=true#/slugs/' ) ); ?>" target="_blank" rel="noopener noreferrer">
							<?php esc_html_e( 'Open slug editor', 'automatic-translate-addon-for-translatepress' ); ?> ↗
						</a>
						<a class="autotp-seo-link-button" href="<?php echo esc_url( $pro_upgrade_url ); ?>" target="_blank" rel="noopener noreferrer">
							<?php esc_html_e( 'Get Pro', 'automatic-translate-addon-for-translatepress' ); ?> ↗
						</a>
					</div>
				</div>
			</section>
			<div class="tpa-dashboard-save-settings">
				<button type="submit" class="tpa-dashboard-btn primary save-settings-btn">
					<?php esc_html_e( 'Save Changes', 'automatic-translate-addon-for-translatepress' ); ?>
				</button>
			</div>
		</form>
	</div>
</div>
