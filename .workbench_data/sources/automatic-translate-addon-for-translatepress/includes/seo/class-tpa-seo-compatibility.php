<?php
/**
 * Detect official TranslatePress SEO Pack and related environment.
 *
 * @package TPA
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

if ( ! class_exists( 'TPA_SEO_Compatibility' ) ) {
	/**
	 * Compatibility helpers for TranslatePress SEO Pack detection.
	 */
	class TPA_SEO_Compatibility {

		const SEO_PACK_PLUGIN_FILES = array(
			'tp-add-on-seo-pack/tp-seo-pack.php',
			'translatepress-seo-pack/tp-seo-pack.php',
		);

		const PREMIUM_PLUGIN_FILES = array(
			'translatepress-business/index.php',
			'translatepress-developer/index.php',
			'translatepress-personal/index.php',
		);

		const PREMIUM_PLUGIN_SLUGS = array(
			'translatepress-business',
			'translatepress-developer',
			'translatepress-personal',
		);

		const SEO_PACK_ADDON_SLUG = 'tp-add-on-seo-pack/tp-seo-pack.php';

		/**
		 * @var bool|null
		 */
		private static $premium_active_cache = null;

		/**
		 * Skip bundled SEO while premium TRP is being activated on this request.
		 *
		 * @return bool
		 */
		public static function is_premium_trp_activation_request() {
			return ! empty( self::get_premium_activation_plugin_files_from_request() );
		}

		/**
		 * @return array<int, string>
		 */
		private static function get_premium_activation_plugin_files_from_request() {
			$plugin_files = array();

			// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- Read-only detection during plugin activation.
			if ( ! empty( $_REQUEST['plugin'] ) ) {
				$plugin_files[] = sanitize_text_field( wp_unslash( $_REQUEST['plugin'] ) );
			}

			// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- Read-only detection during plugin activation.
			if ( ! empty( $_REQUEST['checked'] ) && is_array( $_REQUEST['checked'] ) ) {
				foreach ( $_REQUEST['checked'] as $checked_plugin ) {
					$plugin_files[] = sanitize_text_field( wp_unslash( $checked_plugin ) );
				}
			}

			// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- Read-only detection during plugin activation.
			if ( ! empty( $_REQUEST['plugins'] ) && is_array( $_REQUEST['plugins'] ) ) {
				foreach ( $_REQUEST['plugins'] as $checked_plugin ) {
					$plugin_files[] = sanitize_text_field( wp_unslash( $checked_plugin ) );
				}
			}

			$matches = array();

			foreach ( $plugin_files as $plugin_file ) {
				if ( self::is_premium_trp_plugin_file( $plugin_file ) ) {
					$matches[] = $plugin_file;
				}
			}

			return $matches;
		}

		/**
		 * @param string $plugin_file Plugin basename.
		 * @return bool
		 */
		public static function is_premium_trp_plugin_file( $plugin_file ) {
			$plugin_file = (string) $plugin_file;

			if ( in_array( $plugin_file, self::PREMIUM_PLUGIN_FILES, true ) ) {
				return true;
			}

			foreach ( self::PREMIUM_PLUGIN_SLUGS as $slug ) {
				if ( false !== strpos( $plugin_file, $slug ) ) {
					return true;
				}
			}

			return false;
		}

		/**
		 * @return bool
		 */
		public static function is_translatepress_premium_active() {
			if ( null !== self::$premium_active_cache ) {
				return self::$premium_active_cache;
			}

			if ( ! function_exists( 'is_plugin_active' ) ) {
				require_once ABSPATH . 'wp-admin/includes/plugin.php';
			}

			foreach ( self::PREMIUM_PLUGIN_FILES as $plugin_file ) {
				if ( is_plugin_active( $plugin_file ) ) {
					self::$premium_active_cache = true;
					return true;
				}
				if ( is_multisite() && function_exists( 'is_plugin_active_for_network' ) && is_plugin_active_for_network( $plugin_file ) ) {
					self::$premium_active_cache = true;
					return true;
				}
			}

			self::$premium_active_cache = (bool) apply_filters( 'tpa_is_translatepress_premium_active', false );

			return self::$premium_active_cache;
		}

		/**
		 * @return bool
		 */
		public static function is_translatepress_premium_seo_addon_enabled() {
			if ( ! self::is_translatepress_premium_active() ) {
				return false;
			}

			$add_ons_settings = get_option( 'trp_add_ons_settings', array() );

			return is_array( $add_ons_settings ) && ! empty( $add_ons_settings[ self::SEO_PACK_ADDON_SLUG ] );
		}

		/**
		 * Whether the official TranslatePress SEO Pack is active.
		 *
		 * @return bool
		 */
		public static function is_official_seo_pack_active() {
			if ( self::is_bundled_seo_pack_loaded() ) {
				return false;
			}

			if ( class_exists( 'TRP_IN_Seo_Pack', false ) ) {
				return true;
			}

			if ( ! function_exists( 'is_plugin_active' ) ) {
				require_once ABSPATH . 'wp-admin/includes/plugin.php';
			}

			foreach ( self::SEO_PACK_PLUGIN_FILES as $plugin_file ) {
				if ( is_plugin_active( $plugin_file ) ) {
					return true;
				}
				if ( is_multisite() && function_exists( 'is_plugin_active_for_network' ) && is_plugin_active_for_network( $plugin_file ) ) {
					return true;
				}
			}

			return self::is_translatepress_premium_seo_addon_enabled();
		}

		/**
		 * @return bool
		 */
		public static function should_load_bundled_seo_pack() {
			if ( self::is_premium_trp_activation_request() || self::is_official_seo_pack_active() ) {
				return false;
			}

			if ( class_exists( 'TPA_SEO_Pack', false ) || class_exists( 'TRP_IN_Seo_Pack', false ) ) {
				return false;
			}

			if ( ! self::is_seo_translations_enabled() && ! self::is_slug_translation_enabled() ) {
				return false;
			}

			// SEO content and manual URL slugs have independent settings.
			return (bool) apply_filters( 'tpa_should_load_bundled_seo_pack', true );
		}

		/**
		 * @return bool
		 */
		public static function is_bundled_seo_pack_loaded() {
			return defined( 'TPA_SEO_PACK_LOADED' ) && TPA_SEO_PACK_LOADED && class_exists( 'TPA_SEO_Pack', false );
		}

		/**
		 * @return bool
		 */
		public static function is_seo_translations_enabled() {
			return '1' === (string) get_option( 'tpa_seo_translations_enabled', '0' );
		}

		/** Whether URL slug translation is enabled, independently of AI translation. */
		public static function is_slug_translation_enabled() {
			// Preserve the previous behavior until the shared setting is saved.
			$default = defined( 'TPAP_VERSION' ) ? get_option( 'tpa_seo_auto_translate_slugs', '0' ) : '1';
			return '1' === (string) get_option( 'tpa_slug_translation_enabled', $default );
		}
	}
}
