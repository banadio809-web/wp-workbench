<?php
/**
 * SEO module bootstrap / orchestrator.
 *
 * @package TPA
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

if ( ! class_exists( 'TPA_SEO' ) ) {
	/**
	 * Main SEO feature loader.
	 */
	class TPA_SEO {

		/**
		 * @var TPA_SEO|null
		 */
		private static $instance = null;

		/**
		 * @return TPA_SEO
		 */
		public static function instance() {
			if ( null === self::$instance ) {
				self::$instance = new self();
			}

			return self::$instance;
		}

		/**
		 * Constructor.
		 */
		private function __construct() {
			require_once TPA_PATH . 'includes/seo/class-tpa-seo-compatibility.php';
			require_once TPA_PATH . 'includes/seo/class-tpa-seo-pack-loader.php';
			require_once TPA_PATH . 'includes/seo/class-tpa-seo-settings.php';
			require_once TPA_PATH . 'includes/seo/seo-pack/tpa-seo-pack-activator.php';
			require_once TPA_PATH . 'includes/seo/class-tpa-slug-editor-ui.php';

			TPA_SEO_Pack_Loader::init();
			TPA_Slug_Editor_UI::init();

			new TPA_SEO_Settings();

			add_filter( 'tpa_editor_extra_data', array( $this, 'add_editor_extra_data' ), 10, 1 );
		}

		/**
		 * Expose SEO flags to the visual editor JS.
		 *
		 * @param array<string, mixed> $extra_data Localized data.
		 * @return array<string, mixed>
		 */
		public function add_editor_extra_data( $extra_data ) {
			if ( ! is_array( $extra_data ) ) {
				$extra_data = array();
			}

			$meta_group_label = function_exists( 'tpa_get_meta_group_label' ) ? tpa_get_meta_group_label() : '';

			$extra_data['slug_enabled'] = TPA_SEO_Compatibility::is_slug_translation_enabled() ? '1' : '0';
			$extra_data['seo_enabled']          = TPA_SEO_Compatibility::is_seo_translations_enabled() ? '1' : '0';
			$extra_data['seo_settings_url']     = admin_url( 'admin.php?page=translatepress-tpap-dashboard&tab=seo' );

			$extra_data['seo_meta_group_label'] = '' !== $meta_group_label ? $meta_group_label : 'Meta Information';

			$extra_data['seo_slug_notices']     = array(
				'both_disabled'       => __( 'Enable SEO and slug translation to include SEO content and URL slugs.', 'automatic-translate-addon-for-translatepress' ),
				'both_disabled_title' => __( 'SEO & slug translation are disabled', 'automatic-translate-addon-for-translatepress' ),
				'both_enable_link'    => __( 'Enable SEO & Slug Translation', 'automatic-translate-addon-for-translatepress' ),
				'seo_disabled'        => __( 'Enable SEO translation to include SEO content.', 'automatic-translate-addon-for-translatepress' ),
				'seo_disabled_title'  => __( 'SEO translation is disabled', 'automatic-translate-addon-for-translatepress' ),
				'sidebar_seo_title' => __( 'SEO Translation Disabled', 'automatic-translate-addon-for-translatepress' ),
				'sidebar_seo_description' => __( 'Enable it to translate SEO content.', 'automatic-translate-addon-for-translatepress' ),
				'sidebar_slug_title' => __( 'Slug Translation Disabled', 'automatic-translate-addon-for-translatepress' ),
				'sidebar_slug_description' => __( 'Enable it to translate URL slugs.', 'automatic-translate-addon-for-translatepress' ),
				'seo_enable_link'     => __( 'Enable SEO Translation', 'automatic-translate-addon-for-translatepress' ),
				'slug_disabled'       => __( 'Enable slug translation to include URL slugs.', 'automatic-translate-addon-for-translatepress' ),
				'slug_disabled_title' => __( 'Slug translation is disabled', 'automatic-translate-addon-for-translatepress' ),
				'slug_enable_link'    => __( 'Enable Slug Translation', 'automatic-translate-addon-for-translatepress' ),
				'enable_link'         => __( 'here', 'automatic-translate-addon-for-translatepress' ),
			);

			return $extra_data;
		}
	}
}
