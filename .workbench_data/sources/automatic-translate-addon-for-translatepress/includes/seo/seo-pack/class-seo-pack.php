<?php


// Exit if accessed directly
if ( !defined('ABSPATH' ) )
    exit();

// phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedClassFound -- Shared TPA class prefix.
class TPA_SEO_Pack {

    protected $loader;
    public $slug_manager;
    protected $settings;
    protected $render;
    /* @var TPA_SEO_Editor_Api_Post_Slug */
    protected $editor_api_post_slug;
    /* @var TPA_SEO_String_Translation */
    protected $string_translation;
    protected $gettext_slugs;
    protected $translatable_slug_hooks;

    /**
     * Timezone helper for sitemap lastmod formatting.
     *
     * @var \TPA\SEO\Timezone
     */
    public $timezone;

    public function __construct() {

        if ( ! defined( 'TPA_SEO_PACK_VERSION' ) ) {
            // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedConstantFound -- Shared TPA constant prefix.
            define( 'TPA_SEO_PACK_VERSION', '1.4.6' );
        }

        if ( ! defined( 'TPA_SEO_PACK_DIR' ) ) {
            // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedConstantFound -- Shared TPA constant prefix.
            define( 'TPA_SEO_PACK_DIR', plugin_dir_path( __FILE__ ) );
        }

        require_once TPA_SEO_PACK_DIR . 'includes/class-slug-query.php';
        require_once TPA_SEO_PACK_DIR . 'includes/string-translation/class-string-translation-editor-actions.php';
        require_once TPA_SEO_PACK_DIR . 'includes/class-slug-manager.php';
        require_once TPA_SEO_PACK_DIR . 'includes/class-editor-api-post-slug.php';
        require_once TPA_SEO_PACK_DIR . 'includes/string-translation/class-string-translation-seo.php';
        require_once TPA_SEO_PACK_DIR . 'includes/string-translation/class-option-based-strings.php';
        // Needed before init: Slug_Manager constructs these in __construct().
        require_once TPA_SEO_PACK_DIR . 'includes/string-translation/class-string-translation-api-taxonomy.php';
        require_once TPA_SEO_PACK_DIR . 'includes/string-translation/class-string-translation-api-post-type-base.php';
        // term / postslug / woocommerce / other-slug APIs are loaded by TRP on init
        // via register_ajax_hooks() using plugin_path from string types config.
        require_once TPA_SEO_PACK_DIR . 'includes/string-translation/class-string-translation-array.php';
        require_once TPA_SEO_PACK_DIR . 'includes/class-gettext-slugs.php';

        $trp                 = TRP_Translate_Press::get_trp_instance();
        $this->loader        = $trp->get_component( 'loader' );
        $trp_settings        = $trp->get_component( 'settings' );
        $this->settings      = $trp_settings->get_settings();
        $this->render        = $trp->get_component( 'translation_render' );

        include_once('includes/class-timezone.php');
        $this->timezone = new TPA\SEO\Timezone;

        $this->loader->add_filter( 'trp_node_accessors', $this, 'add_seo_node_accessor_details', 10, 1 );

        if ( TPA_SEO_Compatibility::is_slug_translation_enabled() ) {
            $this->register_slug_hooks();
        }

        // Yoast SEO Sitemap Support
        // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- TranslatePress SEO Pack hook compatibility.
        if ( !apply_filters('trp_disable_languages_sitemap', false)){
            $this->loader->add_action( 'pre_get_posts', $this, 'wpseo_init_sitemap', 1 );
            $this->loader->add_action( 'wpseo_sitemap_url', $this, 'sitemap_add_language_urls', 10, 2 );
            // clear sitemap when saving TP settings.
            $this->loader->add_filter( 'trp_extra_sanitize_settings', $this, 'wpseo_clear_sitemap', 10 );
        }

        // RankMath Sitemap Support
        // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- TranslatePress hook.
        if ( !apply_filters('trp_disable_languages_sitemap', false)){
            $this->loader->add_action( 'parse_query', $this, 'rankmath_init_sitemap', 0 );
            $this->loader->add_action( 'rank_math/sitemap/url', $this, 'sitemap_add_language_urls', 10, 2 );
        }

        //SeoPress Sitemap Support
        // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- TranslatePress hook.
        if ( !apply_filters('trp_disable_languages_sitemap', false)){
            $this->loader->add_action( 'seopress_sitemaps_url', $this, 'sitemap_add_language_urls', 10, 2 );
            $this->loader->add_action( 'seopress_sitemaps_urlset', $this, 'sitemap_add_xhtml_to_urlset', 10, 1 );
        }

        // All In One SEO Support
        // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- TranslatePress hook.
        if ( !apply_filters('trp_disable_languages_sitemap', false)){
            $this->loader->add_action( 'aiosp_sitemap_data', $this, 'aiosp_sitemap_data', 1, 4 );

            $this->loader->add_action( 'aioseo_sitemap_posts', $this, 'aiosp_sitemap_add_language_urls', 1, 1 );
            $this->loader->add_action( 'aioseo_sitemap_terms', $this, 'aiosp_sitemap_add_language_urls', 1, 1 );
        }

        //schema.org support
        $this->loader->add_filter( 'trp_before_translate_content', $this, 'append_schema_data', 10 );//append in translation editor the nodes we want to translate to the html so we have access in the String Dropdown
        $this->loader->add_filter( 'trp_process_other_text_nodes', $this, 'translate_schema_data', 10 );//translate the nodes inside the schema json

        $this->loader->add_action( 'plugins_loaded', $this, 'check_for_necessary_updates', 10 );


    }

    /** Register URL slug editing and routing independently of SEO meta translation. */
    private function register_slug_hooks() {
        $this->slug_manager         = new TPA_SEO_Slug_Manager( $this->settings );
        $this->editor_api_post_slug = new TPA_SEO_Editor_Api_Post_Slug( $this->settings );
        $this->string_translation   = new TPA_SEO_String_Translation();
        $this->gettext_slugs        = new TPA_SEO_Gettext_Slugs( $this->settings, $this->slug_manager );


        $this->loader->add_filter( 'trp_st_string_types_config', $this->string_translation, 'add_string_translation_types', 10, 2 );
        $this->loader->add_filter( 'trp_editors_navigation', $this->string_translation, 'enable_editors_navigation', 10, 1 );

        $this->loader->add_action( 'plugins_loaded', $this->slug_manager, 'translate_request_uri', 3, 1 );
        $this->loader->add_action( 'template_redirect', $this->slug_manager, 'set_reset_pass_cookie', 1 );

        $this->loader->add_action( 'wp_head', $this->slug_manager, 'add_slug_as_meta_tag', 1 );

        $this->loader->add_filter( 'trp_translateable_strings', $this->slug_manager, 'include_slug_for_machine_translation', 10, 6 );
        $this->loader->add_action( 'trp_translateable_information', $this->slug_manager, 'save_machine_translated_slug', 10, 3 );

        $this->loader->add_action( 'wp_ajax_trp_get_translations_postslug', $this->editor_api_post_slug, 'postslug_get_translations' );
        $this->loader->add_action( 'wp_ajax_trp_save_translations_postslug', $this->editor_api_post_slug, 'postslug_save_translations' );

        $this->loader->add_filter( 'wp_insert_post_data', $this->slug_manager, 'ensure_post_or_term_slug_uniqueness' );
        $this->loader->add_filter( 'wp_insert_term_data', $this->slug_manager, 'ensure_post_or_term_slug_uniqueness' );
        $this->loader->add_filter( 'wp_update_term_data', $this->slug_manager, 'ensure_post_or_term_slug_uniqueness' );


        //Filter our on language switcher links, hopefully that's all it does :)
        $this->loader->add_filter( 'trp_get_url_for_language', $this->slug_manager, 'get_slug_translated_url_for_language', 10, 3 );

        // Fix oEmbed 404 for URLs with translated slugs
        $this->loader->add_filter( 'oembed_request_post_id', $this->slug_manager, 'fix_oembed_request_post_id', 10, 2 );

        //WooCommerce slugs translation
        // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- TranslatePress hook.
        if ( class_exists( 'WooCommerce' ) || apply_filters( 'trp_enable_gettext_slugs_translation', false ) ) {
            $this->loader->add_filter( 'gettext_with_context', $this->gettext_slugs, 'keep_default_slugs', 99999999, 4 );
            $this->loader->add_action( 'init', $this->gettext_slugs, 'add_slug_translation_in_db' );
        }

        //add compatibility with the Buisness Directory Plugin
        $this->loader->add_filter('wpbdp_get_option_permalinks-category-slug', $this->slug_manager, 'business_directory_plugin_compatibility', 10 );//filter the wpbdp_category option that is used by the plugin directly to create links

        // This is moved on plugins loaded so it's triggered after Multiple Domains addon. Otherwise, Multiple Domains can't properly set the current language.
        $this->loader->add_action( 'plugins_loaded', $this, 'add_filters_for_internal_link_translation', 10 );

        // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- TranslatePress hook.
        if ( apply_filters( 'trp_should_defer_internal_link_translation_hooks', true ) )
            $this->loader->add_action( 'template_redirect', $this, 'defer_internal_link_translation_hooks', 9 );

        $this->call_function_adding_original_slugs_on_default_lang();
    }

    public function wpseo_init_sitemap() {
        global $wp_query;
        if ( !empty( $wp_query ) ) {
            $type = get_query_var( 'sitemap', '' );
            add_filter( "wpseo_sitemap_{$type}_urlset",  array( $this, 'sitemap_add_xhtml_to_urlset' ) );
        }
    }

    public function add_filters_for_internal_link_translation(){
        global $TRP_LANGUAGE;

        if ( $TRP_LANGUAGE === $this->settings['default-language'] ) return;

        $priority = 99;

        // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- TranslatePress hook.
        $this->translatable_slug_hooks = apply_filters( 'trp_translatable_slug_hooks_array', [
            'post_type_link', 'page_link', 'post_link', 'post_type_archive_link', 'term_link', 'get_pagenum_link', 'attachment_link',
            'woocommerce_get_cart_url', 'woocommerce_get_endpoint_url', 'woocommerce_get_checkout_url', 'woocommerce_cart_item_permalink'
        ]);

        foreach ( $this->translatable_slug_hooks as $hook ){
            $this->loader->add_filter( $hook, $this->slug_manager, 'translate_slugs_on_internal_links', $priority, 1 );
        }
    }

    /**
     * Defers the application of internal link translation filters until after WordPress's
     * canonical redirection logic (redirect_canonical) has executed.
     *
     * This method prevents redirect loops that occur when TranslatePress rewrites the
     * `$_SERVER['REQUEST_URI']` to simulate the default language page for translated slugs.
     *
     * Since `redirect_canonical()` compares the request URI to `get_permalink()`, this mismatch
     * may trigger an unnecessary redirect, resulting in a loop.
     *
     * By removing the internal link translation filters before the canonical redirect runs
     * (priority 10) and re-attaching them afterward (priority 11), the function ensures that
     * permalink comparison in `redirect_canonical()` is based on unmodified slugs.
     *
     * @return void
     */
    public function defer_internal_link_translation_hooks() {
        global $TRP_LANGUAGE;

        if ( $TRP_LANGUAGE === $this->settings['default-language'] || ( isset( $_SERVER['REQUEST_URI'] ) && $_SERVER['REQUEST_URI'] === get_permalink() ) ) {
            return;
        }

        $template_redirect_priority = 11;
        $translate_slugs_priority   = 99;

        // Remove filters right before redirect_canonical fires
        foreach ( $this->translatable_slug_hooks as $hook ) {
            remove_filter( $hook, [ $this->slug_manager, 'translate_slugs_on_internal_links' ], $translate_slugs_priority );
        }

        // Add the filters back after canonical redirect
        add_action( 'template_redirect', function () use ( $translate_slugs_priority ) {
            foreach ( $this->translatable_slug_hooks as $hook ) {
                add_filter( $hook, [ $this->slug_manager, 'translate_slugs_on_internal_links' ], $translate_slugs_priority, 1 );
            }
        }, $template_redirect_priority );
    }

    public function call_function_adding_original_slugs_on_default_lang(){
        global $TRP_LANGUAGE;

        if ( $TRP_LANGUAGE != $this->settings['default-language'] ) return;

        $this->loader->add_action( 'wp_footer', $this->slug_manager, 'include_slug_for_machine_translation' );

    }

    public function rankmath_init_sitemap(){
        global $wp_query;
        if( !empty($wp_query) ){
            $type = get_query_var( 'sitemap', '' );
            add_filter( "rank_math/sitemap/{$type}_urlset",  array( $this, 'sitemap_add_xhtml_to_urlset' ) );
        }
    }

    public function sitemap_add_xhtml_to_urlset( $urlset ){
        $urlset = str_replace(  '<urlset', '<urlset xmlns:xhtml="http://www.w3.org/1999/xhtml" ', $urlset);
        return $urlset;
    }

    public function sitemap_add_language_urls( $output, $url ){

        if (empty($url['loc'])) {
            return $output;
        }

        $date = null;

        // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- TranslatePress hook.
        $url = apply_filters( 'trp_filter_url_sitemap_before_output', $url );

        if ( ! empty( $url['mod'] ) ) {
            $date = $this->timezone->format_date( $url['mod'] );
        }

        $trp           = TRP_Translate_Press::get_trp_instance();
        $url_converter = $trp->get_component( 'url_converter' );
        $settings      = $this->settings;
        $languages     = $settings['publish-languages'];

        $alternate       = '';
        $other_lang_urls = array();

        /* The original sitemaps urls are generated in a translation language instead of a default language if
         * the "Use subdirectory for default language" is on and the first language is not the default one.
         * Thus the urls come with the language slug of an translated language and all the other ones
         * except $original_language need to be generated.
        */
        $original_language = ( isset( $this->settings['add-subdirectory-to-default-language'] ) && $this->settings['add-subdirectory-to-default-language'] == 'yes' && isset( $this->settings['publish-languages'][0] ) ) ? $settings['publish-languages'][0] : $settings['default-language'];

        /**
         * Filter the language that the sitemap URL is considered to be for.
         * Used by Multiple Domains addon to detect language from URL domain.
         *
         * @param string $original_language The language code that the URL is for
         * @param string $url_loc           The URL being processed
         * @param array  $settings          TranslatePress settings
         */
        // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- TranslatePress hook.
        $original_language = apply_filters( 'trp_sitemap_url_original_language', $original_language, $url['loc'], $settings );

        $region_independent_languages           = array();
        $hreflang_duplicates                    = array();
        $hreflang_duplicates_region_independent = array();

        foreach ( $languages as $language ) {
            // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- TranslatePress hook.
            $add_language = apply_filters( 'trp_add_language_url_to_sitemap', true, $language, $url, $output );

            if ( ! $add_language ){
                continue;
            }
            // hreflang should have - instead of _ . For example: en-EN, not en_EN like the locale

            // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- TranslatePress hook.
            if ( apply_filters( 'trp_add_country_hreflang_tags', true ) ) {
                $hreflang              = $url_converter->strip_formality_from_language_code( $language ); // returns the language without formality
                // hreflang should have - instead of _ . For example: en-EN, not en_EN like the locale
                $hreflang              = str_replace( '_', '-', $hreflang );
                // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- TranslatePress hook.
                $hreflang              = apply_filters( 'trp_hreflang', $hreflang, $language );
                $hreflang_duplicates[] = $hreflang;
                $alternate .= '<xhtml:link rel="alternate" hreflang="' . esc_attr( $hreflang ) . '" href="' . esc_url( $url_converter->get_url_for_language( $language, $url["loc"] ) ) . '"/>' . "\n";
            }

            // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- TranslatePress hook.
            if ( apply_filters( 'trp_add_region_independent_hreflang_tags', true ) ) {
                $language_independent_hreflang = strtok( $language, '_' );
                // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- TranslatePress hook.
                $language_independent_hreflang = apply_filters( 'trp_hreflang', $language_independent_hreflang, $language );
                if ( !empty( $language_independent_hreflang ) && !in_array( $language_independent_hreflang, $region_independent_languages ) ) {
                    $region_independent_languages[]                      = $language_independent_hreflang;
                    $hreflang_duplicates_region_independent[ $language ] = '<xhtml:link rel="alternate" hreflang="' . esc_attr( $language_independent_hreflang ) . '" href="' . esc_url( $url_converter->get_url_for_language( $language, $url["loc"] ) ) . '"/>' . "\n";

                }
            }

            if ( $language != $original_language ) {
                $lastmod = '';
                if (!empty( $date )){
                    // phpcs:ignore wp_function_not_compatible_with_requires_wp -- Guarded by function_exists() for backward compatibility.
                    $lastmod = '<lastmod>' . esc_xml( $date ) . '</lastmod>' . "\n";
                }

                // add images if it's set
                $images = '';
                if( isset($url['images']) && is_array($url['images']) ){
                    foreach ($url['images'] as $image) {
                        if ( empty( $image['src'] ) ) {
                            continue;
                        }
                        $images .= '<image:image><image:loc>' . esc_url( $image['src'] ) . '</image:loc></image:image>' . "\n";
                    }
                }

                // add news tags if it's set. SEOPress uses them.
                $news = '';
                if( isset($url['news']) && is_array($url['news']) ){
                    $news_name  = isset( $url['news']['name'] ) ? $url['news']['name'] : '';
                    $news_date  = isset( $url['news']['publication_date'] ) ? $url['news']['publication_date'] : '';
                    $news_title = isset( $url['news']['title'] ) ? $url['news']['title'] : '';

                    $news .= '<news:news>';
                    $news .= "\n";
                    $news .= '<news:publication>';
                    $news .= "\n";
                    // phpcs:ignore wp_function_not_compatible_with_requires_wp -- Guarded by function_exists() for backward compatibility.
                    $news .= '<news:name>' . esc_xml( $news_name ) . '</news:name>';
                    $news .= "\n";
                    // phpcs:ignore wp_function_not_compatible_with_requires_wp -- Guarded by function_exists() for backward compatibility.
                    $news .= '<news:language>' . esc_xml( $hreflang ) . '</news:language>';
                    $news .= "\n";
                    $news .= '</news:publication>';
                    $news .= "\n";
                    $news .= '<news:publication_date>';
                    // phpcs:ignore wp_function_not_compatible_with_requires_wp -- Guarded by function_exists() for backward compatibility.
                    $news .= esc_xml( $news_date );
                    $news .= '</news:publication_date>';
                    $news .= "\n";
                    $news .= '<news:title>';
                    // phpcs:ignore wp_function_not_compatible_with_requires_wp -- Guarded by function_exists() for backward compatibility.
                    $news .= esc_xml( $news_title );
                    $news .= '</news:title>';
                    $news .= "\n";
                    $news .= '</news:news>';
                    $news .= "\n";
                }

                $other_lang_urls[] = "\n<url>\n<loc>" . esc_url($url_converter->get_url_for_language($language, $url["loc"]) ) . "</loc>\n" . $lastmod . $images . $news ;
            }
        }

        foreach ( $languages as $language ) {
            $language_hreflang = strtok( $language, '_' );
            // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- TranslatePress hook.
            $language_hreflang = apply_filters( 'trp_hreflang', $language_hreflang, $language );
            if ( !in_array( $language_hreflang, $hreflang_duplicates ) ) {
                if ( isset( $hreflang_duplicates_region_independent[ $language ] ) ) {
                    $alternate .= $hreflang_duplicates_region_independent[ $language ]; /* phpcs:ignore */ /* escaped inside the array */
                }
            }
        }

        // add support for x-default hreflang.
        if ( !empty( $this->settings['trp_advanced_settings']['enable_hreflang_xdefault'] ) && $this->settings['trp_advanced_settings']['enable_hreflang_xdefault'] != 'disabled' && in_array( $this->settings['trp_advanced_settings']['enable_hreflang_xdefault'], $this->settings['translation-languages'] ) ) {
            $default_lang = $this->settings['trp_advanced_settings']['enable_hreflang_xdefault'];
            $alternate .= "<xhtml:link rel='alternate' hreflang='x-default' href='" . esc_url( $url_converter->get_url_for_language( $default_lang, $url["loc"] ) ) . "' />\n";
        }

        foreach ( $other_lang_urls as &$value){
            $value .= $alternate . "</url>\n";
        }
        $all_lang_urls = implode( '', $other_lang_urls );

        $new_output = str_replace("</url>", $alternate . "</url>" . $all_lang_urls , $output);

        /* Rewrite the original <loc> so it reflects $original_language. Covers two cases:
         *  - "Use a subdirectory for the default language" = Yes: adds the missing lang slug
         *  - Different Domain per Language on a secondary domain: applies the translated slug
         */
        $translated_loc = $url_converter->get_url_for_language( $original_language, $url['loc'] );
        if ( $translated_loc !== $url['loc'] ) {
            $new_output = str_replace( '<loc>' . $url['loc'] . '</loc>', '<loc>' . $translated_loc . '</loc>', $new_output );
        }

        /* Clean the final output for any leftover #TRPLINKPROCESSED strings as they are not needed after
         * An alternative to doing that here would be in the class-url-converter inside get_url_for_language function
        */
        $new_output = str_replace("#TRPLINKPROCESSED", '', $new_output);
        // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- TranslatePress hook.
        return apply_filters( 'trp_xml_sitemap_output_for_url', $new_output, $output, $settings, $alternate, $all_lang_urls, $url );
    }

    static function wpseo_clear_sitemap($settings){
        tpa_seo_wpseo_clear_sitemap();
        return $settings;
    }

    public function aiosp_sitemap_data($sitemap_data, $sitemap_type, $page_number, $aioseop_options){

        if( $sitemap_type == 'root' )
            return $sitemap_data;

        return $this->aiosp_sitemap_add_language_urls( $sitemap_data );

    }

    public function aiosp_sitemap_add_language_urls( $entries ){

        if( empty( $entries ) )
            return $entries;

        $trp_sitemap_data = [];

        foreach( $entries as $url ){
            $trp                = TRP_Translate_Press::get_trp_instance();
            $url_converter      = $trp->get_component( 'url_converter' );
            $settings           = $this->settings;
            $languages          = $settings['publish-languages'];
            $trp_render         = $trp->get_component('translation_render');

            if ( $trp_render->is_first_language_not_default_language() ) {
                $url['loc'] = $url_converter->get_url_for_language( $settings['default-language'], $url["loc"], null );
            }

            $trp_sitemap_data[] = $url;
            foreach( $languages as $language ){
                // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- TranslatePress hook.
                $add_language = apply_filters( 'trp_add_language_url_to_sitemap', true, $language, $url, '' );

                if ( ! $add_language )
                    continue;

                $url_backup = $url;
                if( $language != $settings['default-language'] ){
                    $url['loc'] = $url_converter->get_url_for_language($language, $url["loc"], null) ;

                    $trp_sitemap_data[] = $url;
                    $url['loc'] = $url_backup['loc'];
                }
            }
        }

        return $trp_sitemap_data;

    }

    public function add_seo_node_accessor_details( $node_accessor_array ){
        if ( class_exists( 'TPA_SEO_Compatibility' ) && ! TPA_SEO_Compatibility::is_seo_translations_enabled() ) {
            return $node_accessor_array;
        }

        $node_accessor_array['image_alt'] = array(
            'selector' => 'img[alt]',
            'accessor' => 'alt',
            'attribute' => true
        );

        $node_accessor_array['image_title'] = array(
            'selector' => 'img[title]',
            'accessor' => 'title',
            'attribute' => true
        );


	    $node_accessor_array['meta_desc'] = array(
		    'selector' => 'meta[name="description"],meta[property="og:title"],meta[property="og:description"],meta[property="og:site_name"],meta[property="og:image:alt"],meta[name="twitter:title"],meta[name="twitter:description"],meta[name="twitter:image:alt"],meta[name="DC.Title"],meta[name="DC.Description"],meta[property="article:section"],meta[property="article:tag"]',
		    'accessor' => 'content',
		    'attribute' => true
	    );

        $node_accessor_array['page_title'] = array(
            'selector' => 'title',
            'accessor' => 'innertext',
            'attribute' => false
        );

        $node_accessor_array['meta_desc_img'] = array(
            'selector' => 'meta[property="og:image"],meta[property="og:image:secure_url"],meta[name="twitter:image"]',
            'accessor' => 'content',
            'attribute' => true
        );

        return $node_accessor_array;
    }

    /**
     * Function that appends the nodes from schema.org json to the html when we are in translation editor so those strings are detected and can be translated
     * @param string $output the html string from translate_page function before it gets processed
     * @return string returns the html string with the schema strings attached or the original one if no schema detected
     */
    public function append_schema_data( $output ){
        if ( class_exists( 'TPA_SEO_Compatibility' ) && ! TPA_SEO_Compatibility::is_seo_translations_enabled() ) {
            return $output;
        }

        //check to see if we are in the editor
        // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- Read-only preview detection from TranslatePress editor.
        $preview_mode = isset($_REQUEST['trp-edit-translation']) && $_REQUEST['trp-edit-translation'] == 'preview';
        if ($preview_mode) {//only do this in the editor

            $json_array = json_decode($output);
            if (!$json_array) {

                //try to create html object with the dom parser
                $html = TranslatePress\str_get_html( $output, true, true, TRP_DEFAULT_TARGET_CHARSET, false, TRP_DEFAULT_BR_TEXT, TRP_DEFAULT_SPAN_TEXT );
                if ( $html ) {

                    foreach ( $html->find( 'script[type="application/ld+json"]' ) as $schema ) {//get all the schema
                        $schema_content = $schema->innertext;

                        if ( $schema_content ) {
                            global $json_schema_remaining_array;
                            // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedVariableFound -- TranslatePress SEO Pack global variable.
                            $json_schema_remaining_array = array();
                            $this->process_schema_json( $schema_content, 'get_schema_nodes' );

                            if ( !empty( $json_schema_remaining_array ) ) {//if we have text from the schema append it to the end of the body tag
                                $body = $html->find( 'body', 0 );
                                if ( $body ) {
                                    $append_schema_info = '';
                                    foreach ( $json_schema_remaining_array as $schema_value ) {
                                        $append_schema_info .= '<div style="display:none">' . $schema_value . '</div>';//don't show it to the user
                                    }
                                    $body->innertext .= $append_schema_info;
                                }
                            }
                        }
                    }

                    $output = $html->save();
                }
            }
        }

        return $output;
    }


    /**
     * Function that translates some of the leaves of a json schema and replaces them in the dom node
     * @param $row a node from html DOM parser
     * @return mixed the node with some of the leaves translated
     */
    function translate_schema_data( $row ){
        if ( class_exists( 'TPA_SEO_Compatibility' ) && ! TPA_SEO_Compatibility::is_seo_translations_enabled() ) {
            return $row;
        }

        $outertext = $row->outertext;
        $parent = $row->parent();
        $trimmed_string = trp_full_trim( $outertext );

        if( $parent->tag === "script" && isset( $parent->attr['type'] ) && $parent->attr['type'] === "application/ld+json"){//this is the type of the script that contains the json
            $json_schema_array = $this->process_schema_json($trimmed_string, 'translate_schema'); //translate here
            if ($json_schema_array !== false) {
                $row->outertext = trp_safe_json_encode( $json_schema_array ); //reencode the JSON
            }
        }

        return $row;
    }

    /**
     * Function that aplies a callback to a valid json object
     * @param $json_text the json in text form
     * @param $action_type
     * @return array|false|mixed
     */
    function process_schema_json( $json_text, $action_type ){
        $json_schema_array = json_decode( $json_text, true );
        if( $json_schema_array && $json_schema_array != $json_text ) { //if we successfully decoded the json
            if ( is_array( $json_schema_array ) ) {
                array_walk_recursive($json_schema_array, array( $this, $action_type ) );//apply the callback
                return $json_schema_array;
            }

        }

        return false;
    }

    /**
     * Funciton that returns the keys of the schema that we allow translation
     * @return mixed|void
     */
    function get_schema_node_keys(){
        // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- TranslatePress hook.
        return apply_filters('trp_schema_node_keys', array( 'name', 'description', 'text' ) );
    }

    /**
     * Callback function that passes through the schema json and populates a global array with the desired text in certain keys
     * @param $value
     * @param $key
     */
    function get_schema_nodes( $value, $key ){
        global $json_schema_remaining_array;
        $schema_node_keys = $this->get_schema_node_keys();
        if( in_array( $key, $schema_node_keys ) ){
            if( !in_array( $value,  $json_schema_remaining_array ) )//don't duplicate strings
                // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedVariableFound -- TranslatePress SEO Pack global variable.
                $json_schema_remaining_array[] = $value;
        }
    }

    /**
     * Callback function that translates some of the keys in the json
     * @param $value
     * @param $key
     */
    function translate_schema( &$value, $key ){
        $schema_node_keys = $this->get_schema_node_keys();
        if( in_array( $key, $schema_node_keys ) ) {
            $value = $this->render->translate_page($value);
        }
    }

    /**
     * Sync bundled SEO Pack version and ensure slug tables exist on first run.
     */
    public function check_for_necessary_updates(){
        $stored_database_version = get_option( 'tpa_seopack_version' );

        // If plugin-specific version is not set, ensure slug tables exist.
        if ( empty( $stored_database_version ) && function_exists( 'tpa_seo_bootstrap_database' ) ) {
            tpa_seo_bootstrap_database();
        }

        if ( version_compare( TPA_SEO_PACK_VERSION, $stored_database_version, '!=' ) ) {
            update_option( 'tpa_seopack_version', TPA_SEO_PACK_VERSION );
            if ( ! get_option( 'trp_seopack_version' ) ) {
                update_option( 'trp_seopack_version', TPA_SEO_PACK_VERSION );
            }
        }
    }

}
