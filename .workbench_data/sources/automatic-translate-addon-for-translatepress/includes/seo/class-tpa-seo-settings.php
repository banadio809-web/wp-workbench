<?php
/**
 * SEO settings persistence and admin notices.
 *
 * @package TPA
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

if ( ! class_exists( 'TPA_SEO_Settings' ) ) {
	/**
	 * Handles SEO settings save/load for the dashboard SEO tab.
	 */
	class TPA_SEO_Settings {

		/**
		 * Constructor.
		 */
		public function __construct() {
			add_action( 'admin_init', array( $this, 'register_settings' ) );
			add_action( 'admin_init', array( $this, 'ensure_default_options' ) );
		}

		/**
		 * Register the SEO options with the WordPress Settings API.
		 *
		 * @return void
		 */
		public function register_settings() {
			register_setting(
				'tpa-seo-settings',
				'tpa_slug_translation_enabled',
				array(
					'type' => 'string',
					'sanitize_callback' => array( $this, 'sanitize_toggle' ),
					'default' => TPA_SEO_Compatibility::is_slug_translation_enabled() ? '1' : '0',
				)
			);

			register_setting(
				'tpa-seo-settings',
				'tpa_seo_translations_enabled',
				array(
					'type'              => 'string',
					'sanitize_callback' => array( $this, 'sanitize_toggle' ),
					'default'           => '0',
				)
			);
		}

		/**
		 * A checkbox value as '1' (on) or '0' (off). An unticked checkbox is not posted at all.
		 *
		 * @param mixed $value Submitted value.
		 * @return string
		 */
		public function sanitize_toggle( $value ) {
			return ( is_scalar( $value ) && '1' === (string) $value ) ? '1' : '0';
		}

		/**
		 * Ensure default options exist after install/update.
		 *
		 * @return void
		 */
		public function ensure_default_options() {
			add_option( 'tpa_slug_translation_enabled', TPA_SEO_Compatibility::is_slug_translation_enabled() ? '1' : '0' );
			$seo_enabled = get_option( 'tpa_seo_translations_enabled', false );
			if ( false === $seo_enabled ) {
				add_option( 'tpa_seo_translations_enabled', '0' );
			} elseif ( '1' !== (string) $seo_enabled && '0' !== (string) $seo_enabled ) {
				update_option( 'tpa_seo_translations_enabled', '0' );
			}
		}
	}
}
