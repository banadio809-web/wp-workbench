<?php
/**
 * Manual slug and string editor presentation for AutoTP Free.
 *
 * @package TPA
 */
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class TPA_Slug_Editor_UI {
	public static function init() {
		add_action( 'trp_string_translation_editor_footer', array( __CLASS__, 'register_assets' ), 5 );
		add_filter( 'trp-styles-for-editor', array( __CLASS__, 'add_styles' ) );
		add_filter( 'trp-scripts-for-editor', array( __CLASS__, 'add_scripts' ) );
		add_filter( 'trp_editor_data', array( __CLASS__, 'filter_editor_data' ) );
		add_filter( 'trp_st_string_types_config', array( __CLASS__, 'filter_search_labels' ), 99 );
	}

	public static function register_assets() {
		if ( defined( 'TPAP_VERSION' ) ) {
			return;
		}
		wp_register_style( 'tpa-slug-editor', TPA_URL . 'assets/css/tpa-slug-editor.css', array( 'trp-editor-style' ), (string) filemtime( TPA_PATH . 'assets/css/tpa-slug-editor.css' ) );
		wp_register_script( 'tpa-string-editor-upgrade', TPA_URL . 'assets/js/tpa-string-editor-upgrade.js', array(), (string) filemtime( TPA_PATH . 'assets/js/tpa-string-editor-upgrade.js' ), true );
		wp_localize_script( 'tpa-string-editor-upgrade', 'tpaStringEditorUpgrade', array(
			'label' => __( 'AI Translate (Pro)', 'automatic-translate-addon-for-translatepress' ),
			'url' => 'https://coolplugins.net/product/automatic-translate-addon-for-translatepress-pro/?utm_source=tpa_plugin&utm_medium=inside&utm_campaign=get_pro&utm_content=string_translation_bulk#pricing',
		) );
		wp_localize_script(
			'tpa-string-editor-upgrade',
			'tpaFreeSlugsUi',
			array(
				'isSlugsEnabled' => TPA_SEO_Compatibility::is_slug_translation_enabled(),
				'isOfficialSeo' => TPA_SEO_Compatibility::is_official_seo_pack_active(),
				'inactiveSlugsHtml' => self::get_inactive_slugs_card_html(),
				'i18n' => array(
					'applyFilters' => __( 'Apply filters', 'automatic-translate-addon-for-translatepress' ),
					'clearFilters' => __( 'Clear filters', 'automatic-translate-addon-for-translatepress' ),
					'backToStrings' => __( 'Back to strings', 'automatic-translate-addon-for-translatepress' ),
					'languageLabel' => __( 'Language', 'automatic-translate-addon-for-translatepress' ),
					'domainLabel' => __( 'Text domain', 'automatic-translate-addon-for-translatepress' ),
					'typeLabel' => __( 'Type', 'automatic-translate-addon-for-translatepress' ),
					'gettextDescription' => __( 'Find, translate, and manage strings from your plugins and theme.', 'automatic-translate-addon-for-translatepress' ),
					'emailsDescription' => __( 'Find and translate the email strings sent by your website.', 'automatic-translate-addon-for-translatepress' ),
					'regularDescription' => __( 'Find and translate text from your website content.', 'automatic-translate-addon-for-translatepress' ),
					'slugsDescription' => __( 'Translate URL slugs to help visitors find your content in their language.', 'automatic-translate-addon-for-translatepress' ),
					'slugEditorTitle' => __( 'Slug Translation', 'automatic-translate-addon-for-translatepress' ),
					'stringEditorTitle' => __( 'String Translation', 'automatic-translate-addon-for-translatepress' ),
					'sourceLabel' => __( 'Source language', 'automatic-translate-addon-for-translatepress' ),
					'translationLabel' => __( 'Translation', 'automatic-translate-addon-for-translatepress' ),
					'slugHelp' => __( 'Use hyphens instead of spaces. Slugs are encoded automatically in URLs.', 'automatic-translate-addon-for-translatepress' ),
					'selectSlugTitle' => __( 'Select a slug to translate', 'automatic-translate-addon-for-translatepress' ),
					'selectSlugDesc' => __( 'Click a slug in the table to view or edit its translation.', 'automatic-translate-addon-for-translatepress' ),
					'selectStringTitle' => __( 'Select a string to translate', 'automatic-translate-addon-for-translatepress' ),
					'selectStringDesc' => __( 'Click a string in the table to view or edit its translation.', 'automatic-translate-addon-for-translatepress' ),
				)
			)
		);
		wp_enqueue_style( 'tpa-slug-editor' );
		wp_enqueue_script( 'tpa-string-editor-upgrade' );
	}

	public static function add_styles( $styles ) {
		if ( ! defined( 'TPAP_VERSION' ) ) {
			$styles[] = 'tpa-slug-editor';
		}
		return $styles;
	}

	public static function add_scripts( $scripts ) {
		if ( ! defined( 'TPAP_VERSION' ) ) {
			if ( TPA_SEO_Compatibility::is_slug_translation_enabled() ) {
				wp_add_inline_script( 'trp-string-translation-editor', 'document.body.classList.add("tpa-seo-redesign-enabled");', 'before' );
			}
			$scripts[] = 'tpa-string-editor-upgrade';
		}
		return $scripts;
	}

	public static function filter_search_labels( $types ) {
		if ( defined( 'TPAP_VERSION' ) || ! TPA_SEO_Compatibility::is_slug_translation_enabled() ) {
			return $types;
		}
		foreach ( $types as &$type ) {
			if ( ! is_array( $type ) ) {
				continue;
			}
			if ( isset( $type['search_name'] ) ) {
				$type['search_name'] = __( 'Apply filters', 'automatic-translate-addon-for-translatepress' );
			}
			if ( isset( $type['categories'] ) ) {
				$type['categories'] = self::filter_search_labels( $type['categories'] );
			}
		}
		return $types;
	}
		public static function filter_editor_data( $trp_editor_data ) {
			if ( defined( 'TPAP_VERSION' ) || ! is_array( $trp_editor_data ) ) {
				return $trp_editor_data;
			}

			$is_official_seo  = class_exists( 'TPA_SEO_Compatibility' ) && TPA_SEO_Compatibility::is_official_seo_pack_active();
			$is_bundled_slugs = class_exists( 'TPA_SEO_Compatibility' ) && TPA_SEO_Compatibility::is_bundled_seo_pack_loaded() && TPA_SEO_Compatibility::is_slug_translation_enabled();

			if ( ! $is_official_seo && ! $is_bundled_slugs ) {
				$trp_editor_data['upsale_slugs_text'] = self::get_inactive_slugs_card_html();
			}

			return $trp_editor_data;
		}

		/**
		 * Generate HTML markup for the inactive URL slug translation card.
		 *
		 * @return string
		 */
		public static function get_inactive_slugs_card_html() {
			$settings_url = admin_url( 'admin.php?page=translatepress-tpap-dashboard&tab=seo' );

			ob_start();
			?>
			<div class="tpa-seo-slugs-inactive-wrapper">
				<div class="tpa-seo-slugs-inactive-card">
					<div class="tpa-seo-slugs-inactive-icon-wrap" aria-hidden="true">
						<svg class="tpa-seo-slugs-inactive-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
							<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path>
							<path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path>
						</svg>
					</div>
					<h3 class="tpa-seo-slugs-card-heading"><?php esc_html_e( 'URL Slug Translation', 'automatic-translate-addon-for-translatepress' ); ?></h3>
					<p class="tpa-seo-slugs-card-desc"><?php esc_html_e( 'Enable URL Slug Translation to translate your URL slugs.', 'automatic-translate-addon-for-translatepress' ); ?></p>
					<div class="tpa-seo-slugs-inactive-path">
						<span><?php esc_html_e( 'Go to AI Translation [TranslatePress] → SEO → URL Slug Translation.', 'automatic-translate-addon-for-translatepress' ); ?></span>
					</div>
					<a href="<?php echo esc_url( $settings_url ); ?>" target="_blank" rel="noopener noreferrer" class="tpa-seo-slugs-inactive-btn">
						<?php esc_html_e( 'Go to settings', 'automatic-translate-addon-for-translatepress' ); ?>
						<span class="tpa-seo-slugs-inactive-btn-arrow">&rarr;</span>
					</a>
				</div>
			</div>
			<?php
			return (string) ob_get_clean();
		}

}
