<?php
/**
 * Bootstrap bundled TPA SEO Pack when the official pack is inactive.
 *
 * @package TPA
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

if ( ! class_exists( 'TPA_SEO_Pack_Loader' ) ) {
	/**
	 * Loads the bundled SEO Pack when the official TranslatePress SEO Pack is not active.
	 */
	class TPA_SEO_Pack_Loader {

		const PACK_DIR = TPA_PATH . 'includes/seo/seo-pack';

		/**
		 * @var bool
		 */
		private static $booted = false;

		/**
		 * @var TPA_SEO_Pack|null
		 */
		private static $seo_pack_instance = null;

		/**
		 * @return void
		 */
		public static function init() {
			add_action( 'plugins_loaded', array( __CLASS__, 'boot' ), 1 );
			add_action( 'plugins_loaded', array( __CLASS__, 'boot_late' ), 3 );
		}

		/**
		 * @return void
		 */
		public static function boot() {
			self::try_boot( false );
		}

		/**
		 * Late boot when TRP was not ready on the first pass.
		 *
		 * @return void
		 */
		public static function boot_late() {
			self::try_boot( true );
		}

		/**
		 * @param bool $register_fallback_hooks Register meta hooks directly when TRP loader already ran.
		 * @return void
		 */
		private static function try_boot( $register_fallback_hooks ) {
			if ( self::$booted || ! self::should_boot() ) {
				return;
			}

			if ( ! class_exists( 'TRP_Translate_Press' ) ) {
				return;
			}

			if ( class_exists( 'TPA_SEO_Pack', false ) || class_exists( 'TRP_IN_Seo_Pack', false ) ) {
				return;
			}

			self::instantiate_bundled_pack();

			if ( $register_fallback_hooks && self::$seo_pack_instance ) {
				self::register_essential_wordpress_hooks( self::$seo_pack_instance );
			}
		}

		/**
		 * @return void
		 */
		private static function instantiate_bundled_pack() {
			if ( self::$booted ) {
				return;
			}

			if ( ! defined( 'TPA_SEO_PACK_LOADED' ) ) {
				define( 'TPA_SEO_PACK_LOADED', true );
			}

			tpa_seo_bootstrap_database();
			require_once trailingslashit( self::PACK_DIR ) . 'class-seo-pack.php';

			if ( ! class_exists( 'TPA_SEO_Pack', false ) ) {
				return;
			}

			TRP_Translate_Press::get_trp_instance();
			self::$seo_pack_instance = new TPA_SEO_Pack();
			self::$booted            = true;
		}

		/**
		 * @return bool
		 */
		private static function should_boot() {
			return class_exists( 'TPA_SEO_Compatibility' ) && TPA_SEO_Compatibility::should_load_bundled_seo_pack();
		}

		/**
		 * @param TPA_SEO_Pack $seo_pack SEO Pack instance.
		 * @return void
		 */
		private static function register_essential_wordpress_hooks( TPA_SEO_Pack $seo_pack ) {
			add_filter( 'trp_node_accessors', array( $seo_pack, 'add_seo_node_accessor_details' ), 10, 1 );
			add_filter( 'trp_before_translate_content', array( $seo_pack, 'append_schema_data' ), 10 );
			add_filter( 'trp_process_other_text_nodes', array( $seo_pack, 'translate_schema_data' ), 10 );
		}
	}
}
