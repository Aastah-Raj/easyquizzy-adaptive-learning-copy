// react-native-razorpay ships with no .d.ts of its own (its typings live only in sample-app scratch
// files, not the package root), so `import RazorpayCheckout from 'react-native-razorpay'` is
// unresolvable to tsc even though the package installs and runs fine. This ambient declaration just
// tells tsc the module exists and gives real shape to the one method actually used
// (RazorpayCheckout.open); it has no effect on the actual bundle.
declare module 'react-native-razorpay' {
  export type RazorpayCheckoutOptions = {
    key: string;
    order_id: string;
    amount: number;
    currency: string;
    name?: string;
    description?: string;
    image?: string;
    prefill?: { email?: string; contact?: string; name?: string };
    theme?: { color?: string };
    [key: string]: any;
  };

  export type RazorpaySuccessResponse = {
    razorpay_payment_id: string;
    razorpay_order_id: string;
    razorpay_signature: string;
  };

  export type RazorpayErrorResponse = {
    code: number;
    description: string;
    [key: string]: any;
  };

  const RazorpayCheckout: {
    open(options: RazorpayCheckoutOptions): Promise<RazorpaySuccessResponse>;
  };

  export default RazorpayCheckout;
}
