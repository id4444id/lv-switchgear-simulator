declare module 'json-logic-js' {
  export function apply(logic: any, data: any): any;
  export function add_operation(name: string, code: (...args: any[]) => any): void;
  export function rm_operation(name: string): void;
  export function is_logic(logic: any): boolean;
  export function truthy(value: any): boolean;
  export function get_operator(logic: any): string | null;
  export function get_values(logic: any): any[];
}
