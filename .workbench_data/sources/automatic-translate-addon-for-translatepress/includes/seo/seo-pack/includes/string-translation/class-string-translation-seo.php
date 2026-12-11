<?php


// Exit if accessed directly
if ( !defined('ABSPATH' ) )
    exit();


// phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedClassFound -- Shared TPA class prefix.
class TPA_SEO_String_Translation {

    public function add_string_translation_types( $string_types_config, $trp_string_translation ) {
        $option_based_strings = new TPA_SEO_Option_Based_Strings();
        $slugs_string_type    = array(
            'slugs' =>
                array(
                    'name'           => __( 'URL Slugs Translation', 'automatic-translate-addon-for-translatepress' ),
                    'tab_name'       => __( 'Slugs', 'automatic-translate-addon-for-translatepress' ),
                    'category_based' => true,
                    'categories'     => array(
                        'taxonomy'       => array(
                            'name'                   => __( 'Taxonomy Slugs', 'automatic-translate-addon-for-translatepress' ),
                            'search_name'            => __( 'Search Taxonomy Slugs', 'automatic-translate-addon-for-translatepress' ),
                            'class_name_suffix'      => 'Taxonomy_Slug',
                            'plugin_path'            => TPA_SEO_PACK_DIR,
                            'nonces'                 => $trp_string_translation->get_nonces_for_type( 'taxonomy' ),
                            'save_nonce'             => wp_create_nonce( 'string_translation_save_strings_taxonomy' ),
                            'table_columns'          => array(
                                'original'   => __( 'Taxonomy Slug', 'automatic-translate-addon-for-translatepress' ),
                                'translated' => __( 'Translation', 'automatic-translate-addon-for-translatepress' )
                            ),
                            'show_original_language' => false,
                            'filters'                => array()
                        ),
                        'term'           => array(
                            'name'                   => __( 'Term Slugs', 'automatic-translate-addon-for-translatepress' ),
                            'search_name'            => __( 'Search Term Slugs', 'automatic-translate-addon-for-translatepress' ),
                            'class_name_suffix'      => 'Term_Slug',
                            'plugin_path'            => TPA_SEO_PACK_DIR,
                            'nonces'                 => $trp_string_translation->get_nonces_for_type( 'term' ),
                            'table_columns'          => array(
                                'original'   => __( 'Term Slug', 'automatic-translate-addon-for-translatepress' ),
                                'translated' => __( 'Translation', 'automatic-translate-addon-for-translatepress' ),
                                'taxonomy'   => __( 'Taxonomy', 'automatic-translate-addon-for-translatepress' )
                            ),
                            'show_original_language' => false,
                            'filters'                => array(
                                'taxonomy' => array_merge(
                                    array( 'trp_default' => __( 'Filter by Taxonomy', 'automatic-translate-addon-for-translatepress' ) ),
                                    $option_based_strings->get_public_slugs( 'taxonomies', true, array(), false )
                                )
                            )
                        ),
                        'postslug'            => array(
                            'name'                   => __( 'Post Slugs', 'automatic-translate-addon-for-translatepress' ),
                            'search_name'            => __( 'Search Post Slugs', 'automatic-translate-addon-for-translatepress' ),
                            'class_name_suffix'      => 'Post_Slug',
                            'plugin_path'            => TPA_SEO_PACK_DIR,
                            'nonces'                 => $trp_string_translation->get_nonces_for_type( 'postslug' ),
                            'table_columns'          => array(
                                'id'         => __( 'Post ID', 'automatic-translate-addon-for-translatepress' ),
                                'original'   => __( 'Post Slug', 'automatic-translate-addon-for-translatepress' ),
                                'translated' => __( 'Translation', 'automatic-translate-addon-for-translatepress' ),
                                'post_type'  => __( 'Post Type', 'automatic-translate-addon-for-translatepress' )
                            ),
                            'show_original_language' => false,
                            'filters'                => array(
                                'post-type'   => array_merge(
                                    array( 'trp_default' => __( 'Filter by Post Type', 'automatic-translate-addon-for-translatepress' ) ),
                                    $option_based_strings->get_public_slugs( 'post_types', true, array(), false )
                                ),
                                'post-status' => array_merge(
                                    array( 'publish' => __( 'Published', 'automatic-translate-addon-for-translatepress' ) ),
                                    array( 'trp_any' => __( 'Any Post Status', 'automatic-translate-addon-for-translatepress' ) ),
                                    get_post_statuses()
                                )
                            )
                        ),
                        'post-type-base' => array(
                            'name'                   => __( 'Post Type Base Slugs', 'automatic-translate-addon-for-translatepress' ),
                            'table_columns'          => array(
                                'original'   => __( 'Post Type Base Slug', 'automatic-translate-addon-for-translatepress' ),
                                'translated' => __( 'Translation', 'automatic-translate-addon-for-translatepress' )
                            ),
                            'show_original_language' => false,
                            'search_name'            => __( 'Search Post Type Base Slugs', 'automatic-translate-addon-for-translatepress' ),
                            'class_name_suffix'      => 'Post_Type_Base_Slug',
                            'plugin_path'            => TPA_SEO_PACK_DIR,
                            'nonces'                 => $trp_string_translation->get_nonces_for_type( 'post-type-base' ),
                            'filters'                => array()
                        )
                    )
                )
        );

        if ( class_exists( 'WooCommerce' ) ) {
            $slugs_string_type['slugs']['categories']['woocommerce-slug'] = array(
                'name'                   => __( 'WooCommerce Slugs', 'automatic-translate-addon-for-translatepress' ),
                'table_columns'          => array(
                    'original'   => __( 'WooCommerce Slug', 'automatic-translate-addon-for-translatepress' ),
                    'translated' => __( 'Translation', 'automatic-translate-addon-for-translatepress' )
                ),
                'show_original_language' => false,
                'search_name'            => __( 'Search WooCommerce Slugs', 'automatic-translate-addon-for-translatepress' ),
                'class_name_suffix'      => 'WooCommerce_Slug',
                'plugin_path'            => TPA_SEO_PACK_DIR,
                'nonces'                 => $trp_string_translation->get_nonces_for_type( 'woocommerce-slug' ),
                'filters'                => array()
            );

        }

        // Add 'other-slug' as the last category
        $slugs_string_type['slugs']['categories']['other-slug'] = array(
            'name' => __('Other Slugs', 'automatic-translate-addon-for-translatepress'),
            'table_columns' => array(
                'original' => __('Other Slugs', 'automatic-translate-addon-for-translatepress'),
                'translated' => __('Translation', 'automatic-translate-addon-for-translatepress')
            ),
            'show_original_language' => false,
            'search_name' => __('Search Other Slugs', 'automatic-translate-addon-for-translatepress'),
            'class_name_suffix' => 'Other_Slug',
            'plugin_path' => TPA_SEO_PACK_DIR,
            'nonces' => $trp_string_translation->get_nonces_for_type('other-slug'),
            'filters' => array()
        );

        return $slugs_string_type + $string_types_config;
    }

    /**
     * Enable navigation tabs
     * Hooked to trp_editors_navigation
     *
     * @param $editors_navigation
     * @return array
     */
    public function enable_editors_navigation( $editors_navigation ){
        $editors_navigation['show'] = true;
        return $editors_navigation;
    }
}