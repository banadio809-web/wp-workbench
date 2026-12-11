<?php


// Exit if accessed directly
if ( !defined('ABSPATH' ) )
    exit();

if( !class_exists('TRP_String_Translation_API_Post_Type_Base_Slug') ) {
    // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedClassFound -- TranslatePress API class.
    class TRP_String_Translation_API_Post_Type_Base_Slug
    {
        protected $type = 'post-type-base';
        protected $option_name = 'trp_post_type_base_slug_translation';
        protected $helper;
        protected $option_based_strings;

        public function __construct($settings)
        {
            $this->helper = new TRP_String_Translation_Helper();
            $this->option_based_strings = new TPA_SEO_Option_Based_Strings();
        }

        public function get_strings()
        {
            $this->helper->check_ajax($this->type, 'get');

            $all_slugs = $this->option_based_strings->get_public_slugs('post_types');

            $return = $this->option_based_strings->get_strings_for_option_based_slug($this->type, $this->option_name, $all_slugs);

            echo trp_safe_json_encode($return);//phpcs:ignore
            wp_die();
        }

        public function save_strings()
        {

            $this->helper->check_ajax($this->type, 'save');

            $this->option_based_strings->save_strings_for_option_based_slug($this->type, $this->option_name);
        }

        /**
         * Get the option name for post type base slugs where they are translated
         * @return string
         */
        public function get_option_name()
        {
            return $this->option_name;
        }

        public function delete_strings() {
            $this->helper->check_ajax( $this->type, 'delete' );
            $original_ids  = $this->helper->get_original_ids_from_post_request();
            $slug_query    = new TPA_SEO_Slug_Query();
            $items_deleted = $slug_query->delete_slugs_with_original_ids( $original_ids );

            echo trp_safe_json_encode( $items_deleted );//phpcs:ignore
            wp_die();

        }
    }
}
