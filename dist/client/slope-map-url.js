(function (window) {
  window.snowEyeSlopeMapUrl = function (config) {
    if (config && config.pdf) return config.pdf.split('#')[0] + '#view=Fit&zoom=page-fit';
    return config && config.page ? config.page : '';
  };
})(window);
