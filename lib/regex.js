export default {
  section: /^\s*\[([^\]]*)\]\s*$/,
  // for a trimmed line; the value keeps its leading space, as \s*(.*) can be quadratic
  param: /^([\w@:._+\-/[\]]+)\s*(?:=(.*))?$/,
  comment: /^\s*[;#].*$/,
  blank: /^\s*$/,
  continuation: /\\[ \t]*$/,
  is_integer: /^-?\d+$/,
  is_float: /^-?\d+\.\d+$/,
  is_truth: /^(?:true|yes|ok|enabled|on|1)$/i,
  is_array: /^(.+)\[\]$/,
}
