<?php

/**
 * Database setup for the bundled TPA SEO Pack.
 *
 * @package TPA
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

if ( ! function_exists( 'tpa_seo_wpseo_clear_sitemap' ) ) {
	// phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedFunctionFound -- Shared TPA function prefix.
	function tpa_seo_wpseo_clear_sitemap() {
		global $wpdb;

		$sql = "
			DELETE
			FROM {$wpdb->options}
			WHERE option_name like '\_transient\_yst\_sm%'
			OR option_name like '\_transient\_timeout\_yst\_sm%'
		";

		// phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared, WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Static SQL to clear Yoast sitemap transients without user input.
		$wpdb->query( $sql );
	}
}

if ( ! function_exists( 'tpa_seo_create_db_tables' ) ) {
	// phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedFunctionFound -- Shared TPA function prefix.
	function tpa_seo_create_db_tables() {
		require_once ABSPATH . 'wp-admin/includes/upgrade.php';

		global $wpdb;

		$trp           = TRP_Translate_Press::get_trp_instance();
		$error_manager = $trp->get_component( 'error_manager' );

		$original_table_name    = $wpdb->prefix . 'trp_slug_originals';
		$translation_table_name = $wpdb->prefix . 'trp_slug_translations';
		$post_table_name        = $wpdb->posts;
		$database_name          = DB_NAME;

		$sql_get_posts_collation = $wpdb->prepare( 'SELECT table_collation FROM information_schema.tables WHERE table_schema = %s AND table_name = %s', $database_name, $post_table_name );
		// phpcs:disable WordPress.DB.PreparedSQL.NotPrepared, WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, PluginCheck.Security.DirectDB.UnescapedDBParameter -- Schema inspection during table creation.
		$collation               = $wpdb->get_var( $sql_get_posts_collation );

		$original_table_exists    = $wpdb->get_var( "SHOW TABLES LIKE '$original_table_name'" ) === $original_table_name;
		$translation_table_exists = $wpdb->get_var( "SHOW TABLES LIKE '$translation_table_name'" ) === $translation_table_name;
		// phpcs:enable WordPress.DB.PreparedSQL.NotPrepared, WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, PluginCheck.Security.DirectDB.UnescapedDBParameter

		if ( ! $original_table_exists ) {
			$sql_original = "CREATE TABLE $original_table_name (
            id INT NOT NULL AUTO_INCREMENT,
            original VARCHAR(200) NOT NULL,
            type VARCHAR(50),
            PRIMARY KEY (id),
            UNIQUE KEY unique_original (original(191))
        ) COLLATE $collation";

			dbDelta( $sql_original );

			if ( $wpdb->last_error ) {
				$error_manager->record_error(
					array(
						'last_error_create_original'     => $wpdb->last_error,
						'message'                        => "Error creating $original_table_name table",
						'disable_automatic_translations' => true,
					)
				);
			}
		}

		if ( ! $translation_table_exists ) {
			$sql_translation = "CREATE TABLE $translation_table_name (
            id INT NOT NULL AUTO_INCREMENT,
            original_id INT NOT NULL,
            translated VARCHAR(255) NOT NULL,
            language VARCHAR(20),
            status INT,
            PRIMARY KEY (id),
            UNIQUE INDEX idx_original_id_language (original_id, language),
            INDEX idx_language (language),
            INDEX idx_translated (translated(191)),
            FOREIGN KEY (original_id) REFERENCES $original_table_name(id) ON DELETE CASCADE
        ) COLLATE $collation";

			dbDelta( $sql_translation );

			if ( $wpdb->last_error ) {
				$error_manager->record_error(
					array(
						'last_error_create_translated'   => $wpdb->last_error,
						'message'                        => "Error creating $translation_table_name table",
						'disable_automatic_translations' => true,
					)
				);
			}
		}
	}
}

if ( ! function_exists( 'tpa_seo_add_woo_translations' ) ) {
	// phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedFunctionFound -- Shared TPA function prefix.
	function tpa_seo_add_woo_translations() {
		$add_gettext_slugs = get_option( 'trp_in_sp_add_gettext_slugs', 'not_set' );

		if ( 'not_set' === $add_gettext_slugs ) {
			update_option( 'trp_in_sp_add_gettext_slugs', 'todo' );
		}
	}
}

if ( ! function_exists( 'tpa_seo_bootstrap_database' ) ) {
	/**
	 * Load activator helpers and ensure SEO slug tables exist.
	 *
	 * @return void
	 */
	// phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedFunctionFound -- Shared TPA function prefix.
	function tpa_seo_bootstrap_database() {
		if ( function_exists( 'tpa_seo_create_db_tables' ) ) {
			tpa_seo_create_db_tables();
		}

		if ( function_exists( 'tpa_seo_add_woo_translations' ) ) {
			tpa_seo_add_woo_translations();
		}
	}
}
