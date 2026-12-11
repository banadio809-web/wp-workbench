<?php


// Exit if accessed directly
if ( !defined('ABSPATH' ) )
    exit();

if ( !class_exists( 'TRP_String_Translation_API_WooCommerce_Slug' ) ) {
    // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedClassFound -- TranslatePress API class.
    class TRP_String_Translation_API_WooCommerce_Slug {
        protected $helper;
        protected $slug_query;

        public function __construct( $settings ) {
            $this->helper     = new TRP_String_Translation_Helper();
            $this->slug_query = new TPA_SEO_Slug_Query();
        }

        public function get_strings() {
            $this->helper->check_ajax( 'woocommerce-slug', 'get' );

            $woo_tax_slugs = array();

            $woocommerce_permalink_options = get_option( 'woocommerce_permalinks', false );
            $woo_cpt_slug                  = $woocommerce_permalink_options['product_base'];
            $cpt_slugs_components          = explode( '/', $woo_cpt_slug );
            foreach ( $cpt_slugs_components as $key => $component ) {
                if ( empty( $component ) || $component == '%product_cat%' ) {
                    unset( $cpt_slugs_components[ $key ] );
                }
            }

            $translated_slugs = $this->slug_query->get_translated_slugs_from_original( array_values( $cpt_slugs_components ) );

            $translationsArray = new TPA_SEO_String_Translation_Array( array_values( $cpt_slugs_components ), $translated_slugs, 'post-type-base' );
            $translationsArray = $translationsArray->get_formatted_translations_array();

            foreach ( $translationsArray as $key => $array ) {
                $dictionary_by_original[ $key ] = [
                    'original'          => $key,
                    'type'              => 'post-type-base',
                    'translationsArray' => $array
                ];
            }

            $woo_tax_slugs[]  = $woocommerce_permalink_options['category_base'];
            $woo_tax_slugs[]  = $woocommerce_permalink_options['tag_base'];
            $translated_slugs = $this->slug_query->get_translated_slugs_from_original( $woo_tax_slugs );

            $translationsArray = new TPA_SEO_String_Translation_Array( array_values( $woo_tax_slugs ), $translated_slugs, 'taxonomy' );
            $translationsArray = $translationsArray->get_formatted_translations_array();

            foreach ( $translationsArray as $key => $array ) {
                $dictionary_by_original[ $key ] = [
                    'original'          => $key,
                    'type'              => 'taxonomy',
                    'translationsArray' => $array
                ];
            }

            $return = array(
                'dictionary' => $dictionary_by_original,
                'totalItems' => count( $dictionary_by_original )
            );

            echo trp_safe_json_encode( $return );//phpcs:ignore
            wp_die();
        }

        // saving will go through cpt and taxonomies save functions
        public function save_strings() {

        }

        public function delete_strings() {
            // won't be used. Woo Slugs actually have "post-type-base" type or "taxonomy" type
            wp_die();
        }
    }
}
